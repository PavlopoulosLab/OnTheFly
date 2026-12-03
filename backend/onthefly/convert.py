"""Turn every accepted input format into a PDF (see the conversion table in docs/ARCHITECTURE.md).

All functions here are blocking; the API runs them in a worker thread. External tools are started with
argument lists (never a shell), inside the document's own directory, using fixed file names
(original.<ext>, document.pdf), with a timeout. Parsing of PDFs (pypdf) and spreadsheets (calamine)
runs in a separate, memory-limited process too (worker.py), since crafted files can make either
use a lot of memory or time.
"""

from __future__ import annotations

import codecs
import json
import logging
import os
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

from pypdf import PdfReader, apply_configuration
from pypdf.errors import PdfReadError

from .config import BACKEND_DIR, EXTENSION_FORMATS, Converters
from .render import (  # noqa: F401  (re-exported: used by tests and older imports)
    MAX_RENDER_PAGES,
    MAX_TABLE_CELLS,
    MAX_TABLE_COLUMNS,
    MAX_TEXT_CHARS,
    parse_table,
    pretty_xml,
    render_table_pdf,
    render_text_pdf,
    render_xml_pdf,
)

log = logging.getLogger(__name__)

PDF_NAME = "document.pdf"

OCR_WARNING = "OCR was used: recognition errors are possible."
OCR_TRUNCATED = (
    "Text recognition stopped early (the scan has too many or too large pages); later pages have no text. "
    "Split the document into smaller files."
)

LOW_DPI = 150

# PDFs: OnTheFly annotates at most this many pages (see main.MAX_PAGES).
MAX_PDF_PAGES = 5_000
# The text-layer check looks at the first pages only, and stops early once it has seen enough text.
INSPECT_SAMPLE_PAGES = 20
INSPECT_MAX_CHARS = 2_000_000
INSPECT_TIMEOUT_S = 60
# Conservative pypdf limits for untrusted PDFs (pypdf's defaults are 75 MB per stream).
PYPDF_LIMITS = dict(
    maximum_declared_stream_length=50_000_000,
    array_based_stream_maximum_output_length=20_000_000,
    jbig2_maximum_output_length=20_000_000,
    lzw_maximum_output_length=20_000_000,
    run_length_maximum_output_length=20_000_000,
    zlib_maximum_output_length=20_000_000,
    brotli_maximum_output_length=20_000_000,
    image_maximum_buffer_size=20_000_000,
    stream_decoding_work_maximum_length=100_000_000,
    xmp_maximum_input_length=1_000_000,
)

# Zip-based formats (.docx .xlsx .xlsm .odt .ods): refuse archives that unpack to huge sizes.
MAX_UNZIPPED_BYTES = 300 * 1024 * 1024
MAX_ZIP_ENTRIES = 10_000
_ZIP_FORMATS = (".docx", ".xlsx", ".xlsm", ".odt", ".ods")

SPREADSHEET_TIMEOUT_S = 120


class ConversionError(Exception):
    """A conversion that cannot succeed; `status` is the HTTP status to report (415, 422, 503)."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass
class ConversionResult:
    pdf_path: Path
    source_format: str
    warnings: list[str] = field(default_factory=list)
    # Worksheets of a spreadsheet: [{"name", "firstPage", "lastPage"}] (0-based, inclusive).
    sections: list[dict] = field(default_factory=list)


# ---------------------------------------------------------------------------------------------------
# Content sniffing
# ---------------------------------------------------------------------------------------------------

_OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_ZIP = b"PK\x03\x04"


def _looks_like(ext: str, head: bytes) -> bool:
    """Cheap magic-byte check that the content matches the extension."""
    stripped = head.lstrip(b"\xef\xbb\xbf \t\r\n")
    if ext == ".pdf":
        return b"%PDF-" in head[:1024]
    if ext in _ZIP_FORMATS:
        return head.startswith(_ZIP)
    if ext == ".doc":
        # Old Word files; Word also saves RTF under .doc. HTML saved as .doc is refused (check_content).
        return head.startswith(_OLE) or stripped.startswith(b"{\\rtf")
    if ext == ".xls":
        return head.startswith(_OLE)  # BIFF; calamine reads neither Excel's HTML nor its 2003 XML
    if ext == ".rtf":
        return stripped.startswith(b"{\\rtf")
    if ext == ".png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if ext == ".bmp":
        return head.startswith(b"BM")
    if ext in (".tif", ".tiff"):
        return head.startswith((b"II*\x00", b"MM\x00*"))
    if ext == ".ps":
        return head.startswith((b"%!", b"\x04%!"))
    if ext == ".eps":
        return head.startswith((b"%!", b"\xc5\xd0\xd3\xc6"))
    if ext in (".txt", ".csv", ".tsv", ".xml"):
        return not _looks_binary(head)
    return False


# The part every document of a ZIP-based format has.
_ZIP_REQUIRED: dict[str, tuple[str, ...]] = {
    ".docx": ("word/document.xml", "word/document2.xml"),
    ".xlsx": ("xl/workbook.xml", "xl/workbook2.xml"),
    ".xlsm": ("xl/workbook.xml", "xl/workbook2.xml"),
    ".odt": ("content.xml",),
    ".ods": ("content.xml",),
}


def _describe(head: bytes) -> str | None:
    """What a file looks like from its first bytes, for error messages."""
    signatures = [
        (b"%PDF", "a PDF"),
        (_ZIP, "a ZIP archive"),
        (_OLE, "an old-format Office file (.doc/.xls)"),
        (b"\x89PNG", "a PNG image"),
        (b"\xff\xd8\xff", "a JPEG image"),
        (b"GIF8", "a GIF image"),
        (b"{\\rtf", "an RTF document"),
        (b"%!", "a PostScript file"),
        (b"\x1f\x8b", "a gzip archive"),
        (b"Rar!", "a RAR archive"),
        (b"7z\xbc\xaf", "a 7-Zip archive"),
        (b"MZ", "a Windows program"),
        (b"\x7fELF", "a program"),
    ]
    for sig, what in signatures:
        if head.startswith(sig):
            return what
    if _looks_like_markup(head):
        return "a web page or XML"
    if not _looks_binary(head):
        return "plain text"
    return None


def _looks_binary(head: bytes) -> bool:
    if head.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE, codecs.BOM_UTF8)):
        return False
    if _utf16_without_bom(head):
        return False
    if b"\x00" in head:
        return True
    # Known binary signatures that should never be named .txt/.csv.
    return head.startswith((b"%PDF", _ZIP, _OLE, b"\x89PNG", b"\xff\xd8\xff", b"GIF8"))


def _utf16_without_bom(head: bytes) -> str | None:
    """'utf-16-le' / 'utf-16-be' when the bytes look like BOM-less UTF-16 text."""
    sample = head[:4096]
    if len(sample) < 8:
        return None
    even_zeros = sample[0::2].count(0)
    odd_zeros = sample[1::2].count(0)
    half = len(sample) / 2
    if odd_zeros > 0.4 * half and even_zeros < 0.05 * half:
        return "utf-16-le"
    if even_zeros > 0.4 * half and odd_zeros < 0.05 * half:
        return "utf-16-be"
    return None


def _looks_like_markup(head: bytes) -> bool:
    """HTML, XML or MHTML (web archive) content, also in UTF-16."""
    encoding = "utf-16" if head.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)) else _utf16_without_bom(head)
    if encoding:
        text = head[: len(head) // 2 * 2].decode(encoding, errors="ignore")
        stripped = text.lstrip("\ufeff \t\r\n").lower().encode("utf-8", "ignore")
    else:
        stripped = head.lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    return stripped.startswith((b"<", b"mime-version"))


def check_content(path: Path, ext: str) -> None:
    """Raise ConversionError 415/422 when the file is empty or its content does not match the extension."""
    with path.open("rb") as fh:
        head = fh.read(8192)
    if not head:
        raise ConversionError(422, "The file is empty.")
    if ext in (".doc", ".xls") and not head.startswith(_OLE) and _looks_like_markup(head):
        # Web pages saved under an Office name. LibreOffice would fetch the resources they link to.
        kind, fix = ("Word", ".docx") if ext == ".doc" else ("Excel", ".xlsx")
        raise ConversionError(
            415,
            f"This {ext} file is really a web page (HTML/XML saved with a {kind} name), which OnTheFly does not "
            f"open. Open it in {kind} or LibreOffice and save it as {fix} or PDF.",
        )
    if ext in _ZIP_FORMATS and head.startswith(_OLE):
        # Office keeps password-protected .docx/.xlsx in an OLE container; old .doc/.xls renamed look the same.
        raise ConversionError(
            415,
            f"This {ext} file is protected by a password, or is an old-format Office file renamed to {ext}. "
            f"Remove the password (or open it and save it again as {ext}) and upload it again.",
        )
    if not _looks_like(ext, head):
        found = _describe(head)
        raise ConversionError(
            415,
            f"The file's content does not look like a {ext} file"
            + (f" (it looks like {found})" if found else "")
            + ". Check that it is not damaged or misnamed; it was not analysed.",
        )
    if ext in _ZIP_FORMATS:
        _check_zip(path, ext)


def _check_zip(path: Path, ext: str) -> None:
    """Refuse damaged archives and zip bombs before any parser unpacks them."""
    try:
        with zipfile.ZipFile(path) as archive:
            entries = archive.infolist()
    except (zipfile.BadZipFile, OSError, ValueError):
        raise ConversionError(422, f"The {ext} file is damaged and cannot be opened.") from None
    if len(entries) > MAX_ZIP_ENTRIES or sum(e.file_size for e in entries) > MAX_UNZIPPED_BYTES:
        raise ConversionError(422, f"The {ext} file unpacks to too much data to be processed.")
    names = {e.filename for e in entries}
    required = _ZIP_REQUIRED.get(ext)
    if required and not any(n in names for n in required):
        raise ConversionError(
            422,
            f"The file is a ZIP archive but not a {ext} document (its {required[0]} part is missing). "
            "Check that it is not damaged or misnamed; it was not analysed.",
        )


# ---------------------------------------------------------------------------------------------------
# Text decoding
# ---------------------------------------------------------------------------------------------------

_BAD_CONTROLS = re.compile(r"[\x00-\x08\x0b\x0e-\x1f\x7f]")


def decode_text(data: bytes) -> str:
    """Decode a text file: BOMs (UTF-8, UTF-16, UTF-32), BOM-less UTF-16, UTF-8, then cp1252/latin-1.

    Newlines are normalised to "\\n"; control characters other than tab, newline and form feed are removed.
    """
    if data.startswith(codecs.BOM_UTF8):
        text = data[3:].decode("utf-8", errors="replace")
    elif data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        text = data.decode("utf-32", errors="replace")
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        text = data.decode("utf-16", errors="replace")
    elif enc := _utf16_without_bom(data):
        text = data.decode(enc, errors="replace")
    else:
        for encoding in ("utf-8", "cp1252"):
            try:
                text = data.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        else:
            text = data.decode("latin-1")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return _BAD_CONTROLS.sub("", text)


# ---------------------------------------------------------------------------------------------------
# Images: resolution
# ---------------------------------------------------------------------------------------------------


def image_dpi(path: Path) -> float | None:
    """Horizontal resolution stored in a PNG/JPEG/BMP/TIFF header, or None when absent."""
    try:
        with path.open("rb") as fh:
            head = fh.read(256 * 1024)
    except OSError:
        return None
    try:
        if head.startswith(b"\x89PNG"):
            i = head.find(b"pHYs")
            if i >= 0:
                x, _y, unit = struct.unpack(">IIB", head[i + 4 : i + 13])
                return x * 0.0254 if unit == 1 and x else None
        elif head.startswith(b"\xff\xd8"):
            i = head.find(b"JFIF\x00")
            if i >= 0:
                unit, x, _y = struct.unpack(">BHH", head[i + 7 : i + 12])
                if x and unit == 1:
                    return float(x)
                if x and unit == 2:
                    return x * 2.54
            return _exif_dpi(head)
        elif head.startswith(b"BM"):
            x = struct.unpack("<i", head[38:42])[0]
            return x * 0.0254 if x > 0 else None
        elif head.startswith((b"II*\x00", b"MM\x00*")):
            return _tiff_dpi(head, 0)
    except (struct.error, IndexError):
        return None
    return None


def _exif_dpi(head: bytes) -> float | None:
    i = head.find(b"Exif\x00\x00")
    return _tiff_dpi(head, i + 6) if i >= 0 else None


def _tiff_dpi(buf: bytes, base: int) -> float | None:
    """XResolution (tag 282) and ResolutionUnit (296) from the first IFD of a TIFF structure at `base`."""
    order = "<" if buf[base : base + 2] == b"II" else ">"
    (ifd,) = struct.unpack(order + "I", buf[base + 4 : base + 8])
    (count,) = struct.unpack(order + "H", buf[base + ifd : base + ifd + 2])
    xres, unit = None, 2
    for k in range(count):
        entry = base + ifd + 2 + 12 * k
        tag, typ, _n, value = struct.unpack(order + "HHI4s", buf[entry : entry + 12])
        if tag == 282 and typ == 5:
            (off,) = struct.unpack(order + "I", value)
            num, den = struct.unpack(order + "II", buf[base + off : base + off + 8])
            xres = num / den if den else None
        elif tag == 296:
            unit = struct.unpack(order + "H", value[:2])[0]
    if not xres:
        return None
    return xres if unit == 2 else xres * 2.54 if unit == 3 else None


# ---------------------------------------------------------------------------------------------------
# External tools
# ---------------------------------------------------------------------------------------------------


class _Job(threading.local):
    """The conversion running in this thread: one overall deadline, and a flag set when the client has gone."""

    deadline: float | None = None
    total: int = 0
    cancel: threading.Event | None = None


_job = _Job()


@contextmanager
def conversion_job(total_timeout: int, cancel: threading.Event | None = None):
    """All tools started inside share one deadline (total_timeout seconds) and stop when `cancel` is set."""
    previous = (_job.deadline, _job.total, _job.cancel)
    _job.deadline, _job.total, _job.cancel = time.monotonic() + total_timeout, total_timeout, cancel
    try:
        yield
    finally:
        _job.deadline, _job.total, _job.cancel = previous


def check_job() -> None:
    """Raise if the conversion in this thread was cancelled or ran out of time."""
    if _job.cancel is not None and _job.cancel.is_set():
        raise ConversionError(499, "The upload was cancelled.")
    if _job.deadline is not None and time.monotonic() >= _job.deadline:
        raise ConversionError(422, f"The conversion took longer than {_job.total} seconds and was stopped.")


def _kill_group(proc: subprocess.Popen) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        proc.kill()
    proc.communicate()


def _run(
    args: list[str], cwd: Path, timeout: int, what: str, env: dict[str, str] | None = None
) -> subprocess.CompletedProcess:
    """Run a converter in its own process group; kill the whole group on timeout or cancellation.

    The step's own timeout is shortened to what is left of the conversion's overall deadline.
    """
    check_job()
    if _job.deadline is not None:
        timeout = max(1, min(timeout, int(_job.deadline - time.monotonic()) + 1))
    env = {**(env or os.environ), "HOME": str(cwd)}  # keep tools from writing into the server user's home
    proc = subprocess.Popen(
        args,
        cwd=cwd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
        env=env,
    )
    stop_at = time.monotonic() + timeout
    while True:
        try:
            out, err = proc.communicate(timeout=max(0.05, min(1.0, stop_at - time.monotonic())))
            break
        except subprocess.TimeoutExpired:
            if _job.cancel is not None and _job.cancel.is_set():
                _kill_group(proc)
                raise ConversionError(499, "The upload was cancelled.") from None
            if time.monotonic() >= stop_at:
                _kill_group(proc)
                raise ConversionError(422, f"{what} took longer than {timeout} seconds and was stopped.") from None
    return subprocess.CompletedProcess(args, proc.returncode, out, err)


def _tail(data: bytes, limit: int = 2000) -> str:
    return data.decode("utf-8", errors="replace")[-limit:].strip()


def _log_failure(what: str, result: subprocess.CompletedProcess) -> None:
    """Converter output is logged for the operator; it is never sent to clients (it contains paths)."""
    log.warning(
        "%s failed (exit %s): stderr=%r stdout=%r", what, result.returncode, _tail(result.stderr), _tail(result.stdout)
    )


# OCR (ONNX Runtime, OpenCV) reserves far more virtual address space than it uses, so it gets a larger
# address-space limit than parsing; images are bounded separately (ocr.MAX_PIXELS).
OCR_MEMORY_MB_DEFAULT = 8192


def run_worker(task: str, args: list[str], cwd: Path, timeout: int, what: str) -> dict:
    """Run a worker.py task in its own process; returns its result or raises ConversionError."""
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, [str(BACKEND_DIR), os.environ.get("PYTHONPATH")]))}
    env.setdefault("MALLOC_ARENA_MAX", "2")  # fewer glibc malloc arenas: lower peak memory per worker
    if task.startswith("ocr-"):
        env["ONTHEFLY_WORKER_MEMORY_MB"] = os.environ.get("ONTHEFLY_OCR_MEMORY_MB", "") or str(OCR_MEMORY_MB_DEFAULT)
    # -P: never import modules from the working directory (the document's directory).
    cmd = [sys.executable, "-P", "-m", "onthefly.worker", task, *args]
    result = _run(cmd, cwd, timeout, what, env=env)
    lines = [ln for ln in result.stdout.decode("utf-8", errors="replace").splitlines() if ln.strip()]
    try:
        answer = json.loads(lines[-1]) if lines else None
    except ValueError:
        answer = None
    if result.returncode != 0 or not isinstance(answer, dict):
        _log_failure(f"worker task {task}", result)
        raise ConversionError(422, f"{what} failed: the file is damaged or too large or complex to process.")
    if not answer.get("ok"):
        if answer.get("status") == 500:
            _log_failure(f"worker task {task}", result)
        elif result.stderr:
            log.info("worker task %s: %s", task, _tail(result.stderr))
        status = answer.get("status") if answer.get("status") in (413, 415, 422) else 422
        raise ConversionError(status, str(answer.get("message") or f"{what} failed."))
    return answer


def _libreoffice(src: Path, doc_dir: Path, conv: Converters, timeout: int) -> Path:
    if not conv.soffice:
        raise ConversionError(503, "Office documents need LibreOffice, which is not installed on this server.")
    # A private profile per conversion: parallel conversions cannot share one, and no state is kept.
    with tempfile.TemporaryDirectory(prefix="lo-profile-", dir=doc_dir) as profile:
        args = [
            conv.soffice,
            f"-env:UserInstallation={Path(profile).as_uri()}",
            "--headless",
            "--norestore",
            "--nologo",
            "--nodefault",
            "--nolockcheck",
            "--convert-to",
            "pdf",
            "--outdir",
            str(doc_dir),
            src.name,
        ]
        result = _run(args, doc_dir, timeout, "LibreOffice")
    produced = doc_dir / (src.stem + ".pdf")
    if result.returncode != 0 or not produced.is_file() or produced.stat().st_size == 0:
        _log_failure("LibreOffice", result)
        raise ConversionError(422, "LibreOffice could not convert this file. It may be damaged or password-protected.")
    target = doc_dir / PDF_NAME
    produced.replace(target)
    return target


def _ocr(task: str, src_name: str, out_name: str, doc_dir: Path, timeout: int) -> dict:
    """RapidOCR (ocr.py) in the worker process: 'ocr-image' or 'ocr-pdf'."""
    answer = run_worker(task, [src_name, out_name], doc_dir, timeout, "Text recognition (OCR)")
    if not (doc_dir / out_name).is_file():
        raise ConversionError(422, "OCR failed: the image or scan could not be read.")
    return answer


def _ghostscript(src: Path, doc_dir: Path, conv: Converters, timeout: int) -> Path:
    if not conv.gs:
        raise ConversionError(503, "PostScript files need Ghostscript, which is not installed on this server.")
    args = [conv.gs, "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-sDEVICE=pdfwrite"]
    if src.suffix.lower() == ".eps":
        args.append("-dEPSCrop")
    args += [f"-sOutputFile={PDF_NAME}", src.name]
    result = _run(args, doc_dir, timeout, "Ghostscript")
    target = doc_dir / PDF_NAME
    if result.returncode != 0 or not target.is_file() or target.stat().st_size == 0:
        _log_failure("Ghostscript", result)
        raise ConversionError(422, "Ghostscript could not convert this file. It may be damaged.")
    return target


# ---------------------------------------------------------------------------------------------------
# PDF checks
# ---------------------------------------------------------------------------------------------------


@dataclass
class PdfCheck:
    pages: int
    has_text: bool
    warnings: list[str]


def inspect_pdf(path: Path, sample_pages: int = INSPECT_SAMPLE_PAGES) -> PdfCheck:
    """Validate a PDF with pypdf. Raises ConversionError 422 for damaged, password-protected or huge files.

    Runs with conservative decompression limits, looks at the first `sample_pages` pages only and stops
    extracting once enough text was seen. Call it through check_pdf (separate process with a timeout).
    """
    with apply_configuration(**PYPDF_LIMITS):
        return _inspect_pdf(path, sample_pages)


def _inspect_pdf(path: Path, sample_pages: int) -> PdfCheck:
    warnings: list[str] = []
    try:
        reader = PdfReader(str(path), strict=False)
        if reader.is_encrypted:
            try:
                if not reader.decrypt(""):
                    raise ConversionError(422, "This PDF is password-protected. Remove the password and upload it again.")
            except ConversionError:
                raise
            except Exception:
                # AES encryption needs an optional crypto library; pdf.js can still open files that only
                # carry an owner password, so let it through.
                warnings.append("This PDF is encrypted; if it needs a password it cannot be displayed.")
                return PdfCheck(pages=-1, has_text=True, warnings=warnings)
        pages = len(reader.pages)
    except ConversionError:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError, OSError, struct.error, AttributeError, RecursionError) as exc:
        raise ConversionError(422, f"The PDF file is damaged and cannot be read ({exc.__class__.__name__}).") from exc
    if pages == 0:
        raise ConversionError(422, "The PDF has no pages.")
    if pages > MAX_PDF_PAGES:
        raise ConversionError(
            422, f"The PDF has {pages:,} pages; OnTheFly handles documents of at most {MAX_PDF_PAGES:,} pages."
        )

    chars = 0  # non-blank characters
    extracted = 0  # all characters, to bound the work
    checked = 0
    for index in range(min(pages, sample_pages)):
        checked += 1
        try:
            text = reader.pages[index].extract_text() or ""
        except Exception:  # text extraction problems are not fatal: pdf.js may still do better
            return PdfCheck(pages=pages, has_text=True, warnings=warnings)
        extracted += len(text)
        chars += len(re.sub(r"\s", "", text))
        if chars >= 200 or extracted >= INSPECT_MAX_CHARS:
            break
    has_text = chars >= 10 * checked or chars >= 200
    return PdfCheck(pages=pages, has_text=has_text, warnings=warnings)


def check_pdf(pdf: Path, doc_dir: Path, timeout: int) -> PdfCheck:
    """inspect_pdf in a separate, memory-limited process with a wall-clock timeout."""
    answer = run_worker("inspect-pdf", [pdf.name], doc_dir, min(timeout, INSPECT_TIMEOUT_S), "Checking the PDF")
    return PdfCheck(
        pages=int(answer.get("pages", -1)),
        has_text=bool(answer.get("has_text", True)),
        warnings=[str(w) for w in answer.get("warnings", [])],
    )


def _ensure_text_layer(pdf: Path, doc_dir: Path, conv: Converters, timeout: int, warnings: list[str]) -> Path:
    """Validate a PDF; when it has (almost) no text, OCR it if possible, otherwise warn."""
    check = check_pdf(pdf, doc_dir, timeout)
    warnings.extend(check.warnings)
    if check.has_text:
        return pdf
    if conv.ocr:
        # Pages that already have text are left alone; the others get an invisible OCR text layer.
        answer = _ocr("ocr-pdf", pdf.name, PDF_NAME + ".ocr", doc_dir, timeout)
        (doc_dir / (PDF_NAME + ".ocr")).replace(doc_dir / PDF_NAME)
        if int(answer.get("ocr_pages", 0)) > 0:
            warnings.append(OCR_WARNING)
        else:
            warnings.append("This document has no text layer and no text was recognised in it, so no entities can be found.")
        if answer.get("truncated"):
            warnings.append(OCR_TRUNCATED)
        return doc_dir / PDF_NAME
    warnings.append(
        "This document has no text layer (it is probably scanned) and OCR (RapidOCR) is not installed on this server, "
        "so no entities can be found."
    )
    return pdf


def _spreadsheet(src: Path, doc_dir: Path, timeout: int) -> tuple[list[str], list[dict]]:
    """Render a workbook (sheets.py) in the worker; returns (warnings, sections)."""
    answer = run_worker(
        "spreadsheet", [src.name, PDF_NAME], doc_dir, min(timeout, SPREADSHEET_TIMEOUT_S), "Reading the spreadsheet"
    )
    sections = []
    for item in answer.get("sections") or []:
        sections.append({"name": str(item["name"]), "firstPage": int(item["firstPage"]), "lastPage": int(item["lastPage"])})
    return [str(w) for w in answer.get("warnings", [])], sections


# ---------------------------------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------------------------------


def convert(
    src: Path,
    ext: str,
    doc_dir: Path,
    conv: Converters,
    timeout: int,
    max_pdf_bytes: int | None = None,
    cancel: threading.Event | None = None,
) -> ConversionResult:
    """Convert `src` (doc_dir/original.<ext>) to doc_dir/document.pdf.

    `timeout` bounds the whole conversion (all steps together); setting `cancel` stops it early.
    """
    with conversion_job(timeout, cancel):
        return _convert(src, ext, doc_dir, conv, timeout, max_pdf_bytes)


def _convert(
    src: Path, ext: str, doc_dir: Path, conv: Converters, timeout: int, max_pdf_bytes: int | None
) -> ConversionResult:
    source_format = EXTENSION_FORMATS.get(ext)
    if source_format is None:
        raise ConversionError(415, f"Files of type {ext or '(no extension)'} are not supported.")
    check_content(src, ext)
    target = doc_dir / PDF_NAME
    warnings: list[str] = []
    sections: list[dict] = []

    if ext == ".pdf":
        shutil.copyfile(src, target)
        _ensure_text_layer(target, doc_dir, conv, timeout, warnings)

    elif source_format == "office":
        _libreoffice(src, doc_dir, conv, timeout)
        _check_size(target, max_pdf_bytes)
        _ensure_text_layer(target, doc_dir, conv, timeout, warnings)

    elif source_format == "table":
        warnings, sections = _spreadsheet(src, doc_dir, timeout)

    elif source_format == "postscript":
        _ghostscript(src, doc_dir, conv, timeout)
        _check_size(target, max_pdf_bytes)
        _ensure_text_layer(target, doc_dir, conv, timeout, warnings)

    elif source_format == "image":
        if not conv.ocr:
            raise ConversionError(503, "Images need OCR (RapidOCR), which is not installed on this server.")
        dpi = image_dpi(src)
        if dpi is not None and dpi < LOW_DPI:
            warnings.append(
                f"The image resolution is low ({dpi:.0f} dpi); text recognition may miss or garble words. "
                "Scans of 300 dpi work best."
            )
        answer = _ocr("ocr-image", src.name, PDF_NAME, doc_dir, timeout)
        if int(answer.get("lines", 0)) == 0:
            warnings.append("No text was recognised in this image, so no entities can be found.")
        else:
            warnings.append(OCR_WARNING)
        if answer.get("truncated"):
            warnings.append(OCR_TRUNCATED)
        _check_size(target, max_pdf_bytes)
        check_pdf(target, doc_dir, timeout)

    else:  # text, csv/tsv, xml
        text = decode_text(src.read_bytes())
        if not text.strip():
            raise ConversionError(422, "The file contains no text.")
        if ext in (".csv", ".tsv"):
            warnings += render_table_pdf(text, ext, target)
        elif ext == ".xml":
            warnings += render_xml_pdf(text, target)
        else:
            warnings += render_text_pdf(text, target)

    check_job()
    if not target.is_file():
        raise ConversionError(422, "The conversion produced no PDF.")
    _check_size(target, max_pdf_bytes)
    return ConversionResult(pdf_path=target, source_format=source_format, warnings=warnings, sections=sections)


def _check_size(pdf: Path, max_bytes: int | None) -> None:
    if max_bytes is not None and pdf.is_file() and pdf.stat().st_size > max_bytes:
        size_mb = pdf.stat().st_size / (1024 * 1024)
        raise ConversionError(
            422,
            f"The converted document is too large ({size_mb:.0f} MB; at most {max_bytes // (1024 * 1024)} MB). "
            "Split it into smaller files.",
        )
