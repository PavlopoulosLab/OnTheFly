"""Document storage on disk and streaming of uploads.

Layout: <storage_dir>/<32-hex uuid>/original.<ext>, document.pdf and meta.json. User-supplied file
names are only kept in meta.json (for display); they never become paths or shell arguments.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import time
import unicodedata
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

from python_multipart.multipart import MultipartParser, parse_options_header

log = logging.getLogger(__name__)

_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")

PDF_NAME = "document.pdf"
META_NAME = "meta.json"
UPLOAD_PART_NAME = "upload.part"


def clean_display_name(name: str | None, default: str = "document") -> str:
    """A file name fit for display: no directories, no control characters, at most 200 characters."""
    name = unicodedata.normalize("NFC", name or "")
    name = re.split(r"[/\\]", name)[-1]
    name = _CONTROL_RE.sub("", name).strip()
    if len(name) > 200:
        stem, dot, ext = name.rpartition(".")
        name = (stem[: 200 - len(ext) - 1] + "." + ext) if dot and len(ext) <= 10 else name[:200]
    return name or default


def file_extension(name: str) -> str:
    """Lower-case extension with the dot ('' if none)."""
    return os.path.splitext(name)[1].lower()


class DocumentStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self._usage: tuple[float, int] | None = None  # (time measured, bytes)

    def usage_bytes(self, max_age_s: float = 5.0) -> int:
        """Total size of the files under the storage root (re-measured at most every `max_age_s` seconds)."""
        now = time.monotonic()
        if self._usage is not None and now - self._usage[0] < max_age_s:
            return self._usage[1]
        total = 0
        stack = [self.root]
        while stack:
            try:
                with os.scandir(stack.pop()) as entries:
                    for entry in entries:
                        try:
                            if entry.is_dir(follow_symlinks=False):
                                stack.append(Path(entry.path))
                            elif entry.is_file(follow_symlinks=False):
                                total += entry.stat(follow_symlinks=False).st_size
                        except OSError:
                            continue
            except OSError:
                continue
        self._usage = (now, total)
        return total

    def forget_usage(self) -> None:
        """Measure again on the next usage_bytes() call (after documents were added or removed)."""
        self._usage = None

    def ensure_root(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)

    def create(self) -> tuple[str, Path]:
        """New empty document directory -> (id, path)."""
        self.ensure_root()
        doc_id = uuid.uuid4().hex
        path = self.root / doc_id
        path.mkdir(mode=0o700)
        return doc_id, path

    def directory(self, doc_id: str) -> Path | None:
        """Directory of an existing document, or None (also for malformed ids)."""
        if not isinstance(doc_id, str) or not _ID_RE.match(doc_id):
            return None
        path = self.root / doc_id
        return path if path.is_dir() else None

    def pdf_path(self, doc_id: str) -> Path | None:
        directory = self.directory(doc_id)
        if directory is None:
            return None
        pdf = directory / PDF_NAME
        return pdf if pdf.is_file() else None

    def write_meta(self, doc_id: str, meta: dict) -> None:
        directory = self.root / doc_id
        tmp = directory / (META_NAME + ".tmp")
        tmp.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        tmp.replace(directory / META_NAME)

    def read_meta(self, doc_id: str) -> dict | None:
        directory = self.directory(doc_id)
        if directory is None:
            return None
        try:
            return json.loads((directory / META_NAME).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def delete(self, doc_id: str) -> bool:
        directory = self.directory(doc_id)
        if directory is None:
            return False
        shutil.rmtree(directory, ignore_errors=True)
        self.forget_usage()
        return True

    def cleanup(self, max_age_hours: float, now: float | None = None) -> int:
        """Delete document directories older than max_age_hours. Returns how many were removed."""
        if not self.root.is_dir():
            return 0
        cutoff = (now if now is not None else time.time()) - max_age_hours * 3600
        removed = 0
        for entry in self.root.iterdir():
            if not _ID_RE.match(entry.name) or not entry.is_dir():
                continue
            try:
                if entry.stat().st_mtime < cutoff:
                    shutil.rmtree(entry, ignore_errors=True)
                    removed += 1
            except OSError:
                continue
        if removed:
            self.forget_usage()
            log.info("retention cleanup removed %d document(s)", removed)
        return removed


# ---------------------------------------------------------------------------------------------------
# Streaming multipart upload
# ---------------------------------------------------------------------------------------------------


class UploadError(Exception):
    """Malformed or incomplete upload (HTTP 400/413)."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class _FilePartWriter:
    """MultipartParser callbacks that write the first `file` part to disk, enforcing the size limit."""

    def __init__(self, dest: Path, max_bytes: int):
        self.dest = dest
        self.max_bytes = max_bytes
        self.filename: str | None = None
        self.size = 0
        self.too_large = False
        self.done = False
        self._fh = None
        self._in_file_part = False
        self._header_field = bytearray()
        self._header_value = bytearray()
        self._headers: dict[bytes, bytes] = {}

    def callbacks(self) -> dict:
        return {
            "on_part_begin": self._part_begin,
            "on_header_field": lambda d, s, e: self._header_field.extend(d[s:e]),
            "on_header_value": lambda d, s, e: self._header_value.extend(d[s:e]),
            "on_header_end": self._header_end,
            "on_headers_finished": self._headers_finished,
            "on_part_data": self._part_data,
            "on_part_end": self._part_end,
        }

    def _part_begin(self) -> None:
        self._headers = {}
        self._in_file_part = False

    def _header_end(self) -> None:
        self._headers[bytes(self._header_field).lower()] = bytes(self._header_value)
        self._header_field.clear()
        self._header_value.clear()

    def _headers_finished(self) -> None:
        disposition, params = parse_options_header(self._headers.get(b"content-disposition", b""))
        if self.done or self._fh is not None or disposition != b"form-data":
            return
        if params.get(b"name") == b"file" and b"filename" in params:
            self.filename = params[b"filename"].decode("utf-8", errors="replace")
            self._fh = self.dest.open("wb")
            self._in_file_part = True

    def _part_data(self, data: bytes, start: int, end: int) -> None:
        if not self._in_file_part or self.too_large:
            return
        self.size += end - start
        if self.size > self.max_bytes:
            self.too_large = True
            return
        self._fh.write(data[start:end])

    def _part_end(self) -> None:
        if self._in_file_part:
            self._fh.close()
            self._in_file_part = False
            self.done = True

    def close(self) -> None:
        if self._fh is not None and not self._fh.closed:
            self._fh.close()


async def receive_upload(
    chunks: AsyncIterator[bytes], content_type: str, dest: Path, max_bytes: int
) -> tuple[str, int]:
    """Stream the multipart field `file` of a request body to `dest`.

    Stops reading as soon as the file exceeds `max_bytes` (UploadError 413). Returns (filename, size).
    """
    mime, params = parse_options_header(content_type or "")
    boundary = params.get(b"boundary")
    if mime != b"multipart/form-data" or not boundary:
        raise UploadError(400, "Send the file as multipart/form-data in a field named 'file'.")

    writer = _FilePartWriter(dest, max_bytes)
    parser = MultipartParser(boundary, writer.callbacks())
    # Other form fields are ignored, but the body as a whole is bounded too.
    body_limit = max_bytes + 1024 * 1024
    received = 0
    try:
        async for chunk in chunks:
            received += len(chunk)
            if received > body_limit:
                writer.too_large = True
            if not writer.too_large:
                parser.write(chunk)
            if writer.too_large:
                break
        else:
            parser.finalize()
    except UploadError:
        raise
    except Exception as exc:  # python-multipart raises various parse errors
        raise UploadError(400, f"The upload could not be read ({exc.__class__.__name__}).") from exc
    finally:
        writer.close()

    if writer.too_large:
        dest.unlink(missing_ok=True)
        raise UploadError(413, f"The file is larger than the {max_bytes // (1024 * 1024)} MB limit.")
    if not writer.done or writer.filename is None:
        dest.unlink(missing_ok=True)
        raise UploadError(400, "No file was received (expected a multipart field named 'file').")
    return writer.filename, writer.size
