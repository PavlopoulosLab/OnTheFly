"""OnTheFly 3.0 REST API (docs/ARCHITECTURE.md) and, when built, the web app.

Run: cd backend && uv run uvicorn onthefly.main:app --port 8080
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import secrets
import shutil
import threading
import time
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote, urlsplit

import anyio
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, StringConstraints, ValidationError
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import ACCEPTED_EXTENSIONS, EXTENSION_FORMATS, VERSION, Settings, load_organisms, organisms_by_taxid
from .convert import ConversionError, convert, conversion_job, run_worker
from .examples import example_path, list_examples, media_type
from .flame import FlameError, build_payload, send_to_flame
from . import viz
from .genemap import GeneMapError, map_genes
from .known import check_known
from .literature import LiteratureError, fetch_article, preview_article
from .entrez import EntrezError
from .entrez import search as entrez_search
from .resolve import StringResolver
from .security import (
    ClientLimits,
    CrossSiteGuardMiddleware,
    RangeGuardMiddleware,
    SecurityHeadersMiddleware,
    content_security_policy,
    inline_script_hashes,
)
from .storage import UPLOAD_PART_NAME, DocumentStore, UploadError, clean_display_name, file_extension, receive_upload
from .tagger import TaggerClient, TaggerError

log = logging.getLogger("onthefly")

CategoryKey = Literal[
    "protein", "chemical", "organism", "go_bp", "go_cc", "go_mf", "tissue", "disease",
    "environment", "apo", "fypo", "mpheno", "nbo", "mammalian_phenotype",
]  # fmt: skip

MAX_PAGES = 5_000
# Characters per /api/annotate request; the web app sends longer documents in several requests, so that one
# request cannot occupy the shared tagger connections for long.
MAX_ANNOTATE_CHARS = 3_000_000
# The web app asks for 500 names at a time.
MAX_RESOLVE_IDS = 2_000
CONCURRENT_CONVERSIONS = 3
# Requests per client address and 10 minutes (generous for people; bounds scripted abuse). A conversion is an
# upload, a pasted text or an example; the web app converts at most 3 files at a time, plus pasted text, and people
# behind one NAT address share the limit (CLIENT_CONVERSIONS: in flight, queued or running, per address).
RATE_WINDOW_S = 600.0
RATE_LIMITS = {
    "convert": (120, RATE_WINDOW_S),
    "annotate": (600, RATE_WINDOW_S),
    "resolve": (600, RATE_WINDOW_S),
    "flame": (60, RATE_WINDOW_S),
    "network": (60, RATE_WINDOW_S),
    "literature": (120, RATE_WINDOW_S),
}
CLIENT_CONVERSIONS = 6

# JSON bodies larger than this are refused (413) before they are read into memory and parsed.
BODY_LIMITS = {
    # JSON escaping (\uXXXX) can make a page up to 6 times longer than its text.
    "/api/annotate": (6 * MAX_ANNOTATE_CHARS + 1024 * 1024, "The document is too long to annotate in one request."),
    "/api/resolve": (512 * 1024, f"Too many identifiers in one request (at most {MAX_RESOLVE_IDS:,})."),
    "/api/flame": (8 * 1024 * 1024, "The gene lists are too large to send to Flame."),
    "/api/documents/literature": (16 * 1024, "The article identifier is too long."),
    "/api/literature/preview": (16 * 1024, "The article identifier is too long."),
    "/api/literature/search": (16 * 1024, "The search is too long."),
    "/api/network/send": (4 * 1024 * 1024, "The network is too large to send."),
    "/api/network/known": (2 * 1024 * 1024, "Too many links to check."),
    "/api/genes/map": (1024 * 1024, "Too many genes to map."),
}

STORAGE_FULL = (
    "The server has no room for new documents right now (its storage is full). Please try again later."
)


# ---------------------------------------------------------------------------------------------------
# Request bodies (frontend/src/types.ts)
# ---------------------------------------------------------------------------------------------------


class AnnotateBody(BaseModel):
    taxid: int = Field(gt=0)
    categories: list[CategoryKey]
    pages: list[str] = Field(max_length=MAX_PAGES)
    # Index of pages[0] in the document, when a long document is sent in several requests (for warnings).
    pageOffset: int = Field(default=0, ge=0, le=100_000)  # noqa: N815 - JSON field name


class TextDocumentBody(BaseModel):
    name: str | None = None
    text: str


class ResolveBody(BaseModel):
    taxid: int = Field(gt=0)
    # Malformed ids are skipped by the resolver (best effort); the length cap keeps the body small.
    ids: list[Annotated[str, StringConstraints(max_length=200)]] = Field(max_length=MAX_RESOLVE_IDS)


class LiteratureSearchBody(BaseModel):
    db: Literal["pubmed", "pmc"] = "pubmed"
    term: Annotated[str, StringConstraints(max_length=1000)]
    start: int = Field(default=0, ge=0, le=990)


class LiteratureBody(BaseModel):
    id: Annotated[str, StringConstraints(max_length=300)]




class NetworkNodeBody(BaseModel):
    name: Annotated[str, StringConstraints(max_length=400)]
    group: Annotated[str, StringConstraints(max_length=200)] = ""
    color: Annotated[str, StringConstraints(max_length=20)] = ""
    mentions: int = 0


class NetworkEdgeBody(BaseModel):
    source: Annotated[str, StringConstraints(max_length=400)]
    target: Annotated[str, StringConstraints(max_length=400)]
    weight: float = 1.0
    relation: Annotated[str, StringConstraints(max_length=60)] = ""


class NetworkBody(BaseModel):
    tool: Literal["norma", "arena3d"]
    name: Annotated[str, StringConstraints(max_length=200)] = ""
    nodes: list[NetworkNodeBody] = Field(max_length=5000)
    edges: list[NetworkEdgeBody] = Field(max_length=20000)


class RefBody(BaseModel):
    type: int
    id: Annotated[str, StringConstraints(max_length=200)]


class PairBody(BaseModel):
    a: RefBody
    b: RefBody


class KnownBody(BaseModel):
    taxid: int = Field(gt=0)
    pairs: list[PairBody] = Field(max_length=5000)


class GeneMapBody(BaseModel):
    taxid: int = Field(gt=0)
    ids: list[Annotated[str, StringConstraints(max_length=200)]] = Field(max_length=5000)
    ortholog_taxid: int | None = Field(default=None, gt=0)


class FlameListBody(BaseModel):
    name: str = ""
    genes: list[str]


class FlameBody(BaseModel):
    organism: int
    lists: list[FlameListBody] = Field(max_length=100)


class BodyLimitMiddleware:
    """Refuse JSON bodies above BODY_LIMITS (413) before FastAPI reads and parses them.

    The declared Content-Length is checked first; otherwise (chunked uploads) the body is read up to the
    limit and then handed on unchanged.
    """

    def __init__(self, app: ASGIApp, limits: dict[str, tuple[int, str]]):
        self.app = app
        self.limits = limits

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        rule = self.limits.get(scope.get("path", "")) if scope["type"] == "http" else None
        if rule is None or scope.get("method") != "POST":
            await self.app(scope, receive, send)
            return
        limit, message = rule
        declared = dict(scope.get("headers") or []).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > limit:
            await JSONResponse(status_code=413, content={"detail": message})(scope, receive, send)
            return
        body = bytearray()
        while True:
            event = await receive()
            if event["type"] == "http.disconnect":
                return
            body += event.get("body", b"")
            if len(body) > limit:
                await JSONResponse(status_code=413, content={"detail": message})(scope, receive, send)
                return
            if not event.get("more_body", False):
                break
        replayed = False

        async def replay() -> Message:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)


def _validation_message(errors: list[dict]) -> str:
    parts = []
    for err in errors[:5]:
        where = ".".join(str(p) for p in err.get("loc", ()) if p != "body")
        parts.append(f"{where}: {err.get('msg', 'invalid value')}" if where else err.get("msg", "invalid value"))
    return "Invalid request: " + "; ".join(parts)


# ---------------------------------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------------------------------


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    store = DocumentStore(settings.storage_dir)
    # The server stops tagging a request a little before the browser's limit for the whole document
    # (annotate_timeout_s), so that the pages done so far still arrive, with a warning.
    tagger = TaggerClient(settings.tagger_url, deadline_s=max(10.0, settings.annotate_timeout_s - 15.0))
    resolver = StringResolver(settings.string_url)
    conversion_slots = anyio.CapacityLimiter(CONCURRENT_CONVERSIONS)
    limits = ClientLimits(CLIENT_CONVERSIONS, RATE_LIMITS)

    def client_of(request: Request) -> str:
        # Behind a reverse proxy, uvicorn --proxy-headers puts the forwarded address here.
        return request.client.host if request.client else "unknown"

    def limit_rate(request: Request, bucket: str) -> None:
        if settings.rate_limits:
            limits.check_rate(client_of(request), bucket)

    @contextlib.asynccontextmanager
    async def lifespan(_app: FastAPI):
        store.ensure_root()
        await anyio.to_thread.run_sync(store.cleanup, settings.retention_hours)

        async def periodic_cleanup() -> None:
            interval = max(600, min(3600, settings.retention_hours * 900))
            while True:
                await asyncio.sleep(interval)
                try:
                    await anyio.to_thread.run_sync(store.cleanup, settings.retention_hours)
                except Exception:  # keep the loop alive
                    log.exception("retention cleanup failed")

        task = asyncio.create_task(periodic_cleanup())
        try:
            yield
        finally:
            task.cancel()

    # Interactive API docs load scripts from a CDN, so they are off unless ONTHEFLY_API_DOCS=1.
    app = FastAPI(
        title="OnTheFly",
        version=VERSION,
        lifespan=lifespan,
        docs_url="/api/docs" if settings.api_docs else None,
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.state.settings = settings
    app.state.store = store
    app.state.tagger = tagger
    app.state.resolver = resolver
    static_root = settings.static_dir.resolve() if settings.static_dir else None
    index_html = static_root / "index.html" if static_root is not None else None
    # Starlette runs the last-added middleware first: headers wrap everything, then the guards, then limits.
    app.add_middleware(BodyLimitMiddleware, limits=BODY_LIMITS)
    app.add_middleware(CrossSiteGuardMiddleware)
    app.add_middleware(RangeGuardMiddleware)
    app.add_middleware(SecurityHeadersMiddleware, csp=content_security_policy(inline_script_hashes(index_html)))
    flame_hosts = {urlsplit(u).hostname or "" for u in (settings.flame_url, settings.flame_public_url) if u}

    @app.exception_handler(RequestValidationError)
    async def on_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": _validation_message(exc.errors())})

    @app.exception_handler(Exception)
    async def on_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        log.exception("unexpected error: %s", exc)
        return JSONResponse(status_code=500, content={"detail": "Internal server error. Please try again."})

    # ---- configuration -------------------------------------------------------------------------

    @app.get("/api/health")
    async def health() -> dict:
        return {"status": "ok"}

    @app.get("/api/config")
    async def get_config() -> dict:
        conv = settings.converters
        return {
            "maxFileMB": settings.max_file_mb,
            "maxOfficeMB": min(settings.max_office_mb, settings.max_file_mb),
            "maxSpreadsheetMB": min(settings.max_spreadsheet_mb, settings.max_file_mb),
            "convertTimeoutS": settings.convert_timeout_s,
            "annotateTimeoutS": settings.annotate_timeout_s,
            "maxFiles": settings.max_files,
            "acceptedExtensions": ACCEPTED_EXTENSIONS,
            "converters": {"libreoffice": conv.libreoffice, "ocr": conv.ocr, "ghostscript": conv.ghostscript},
            "flameUrl": settings.flame_url,
            "taggerUrl": settings.tagger_url,
            "version": VERSION,
            "retentionHours": settings.retention_hours,
        }

    @app.get("/api/organisms")
    async def get_organisms() -> list[dict]:
        return load_organisms()

    # ---- documents -----------------------------------------------------------------------------

    async def ensure_space(incoming: int = 0) -> None:
        """507 when the storage quota (ONTHEFLY_MAX_STORAGE_MB) has no room for `incoming` more bytes."""
        used = await anyio.to_thread.run_sync(store.usage_bytes)
        if used + incoming > settings.max_storage_bytes:
            log.warning("storage quota reached: %d of %d bytes used", used, settings.max_storage_bytes)
            raise HTTPException(507, STORAGE_FULL)

    async def convert_and_register(
        request: Request,
        doc_id: str,
        doc_dir: Path,
        src: Path,
        ext: str,
        name: str,
        size: int,
        extra_warnings: list[str] | None = None,
    ) -> dict:
        """Convert a stored original to PDF and write its metadata; removes the document on failure.

        The conversion stops when the client disconnects (closed tab, cancelled upload) and has one overall
        deadline (ONTHEFLY_CONVERT_TIMEOUT_S), whatever the number of steps.
        """
        cancel = threading.Event()

        async def watch_disconnect() -> None:
            while not cancel.is_set():
                if await request.is_disconnected():
                    cancel.set()
                    return
                await anyio.sleep(1)

        try:
            async with conversion_slots:
                watcher = asyncio.create_task(watch_disconnect())
                try:
                    result = await anyio.to_thread.run_sync(
                        lambda: convert(
                            src, ext, doc_dir, settings.converters, settings.convert_timeout_s,
                            settings.max_pdf_bytes, cancel,
                        )
                    )
                finally:
                    cancel.set()
                    watcher.cancel()
        except ConversionError as exc:
            store.delete(doc_id)
            if exc.status == 499:
                log.info("conversion of a %s file stopped: the client disconnected", ext)
            raise HTTPException(exc.status, exc.message) from None
        except Exception:
            store.delete(doc_id)
            log.exception("conversion of a %s file failed", ext)
            raise HTTPException(422, "The file could not be converted. It may be damaged.") from None
        info = {
            "id": doc_id,
            "name": name,
            "pdfUrl": f"/api/documents/{doc_id}/pdf",
            "sizeBytes": size,
            "sourceFormat": result.source_format,
            "warnings": [*(extra_warnings or []), *result.warnings],
        }
        if result.sections:
            info["sections"] = result.sections
        store.forget_usage()
        try:
            await ensure_space()
        except HTTPException:
            store.delete(doc_id)
            raise
        store.write_meta(doc_id, {**info, "created": time.time()})
        return info

    @contextlib.asynccontextmanager
    async def conversion_quota(request: Request):
        """Rate limit plus at most CLIENT_CONVERSIONS conversions in flight per client (429 otherwise)."""
        if not settings.rate_limits:
            yield
            return
        client = client_of(request)
        limits.check_rate(client, "convert")
        limits.acquire(client)
        try:
            yield
        finally:
            limits.release(client)

    @app.post("/api/documents", status_code=201)
    async def upload_document(request: Request) -> dict:
        async with conversion_quota(request):
            return await _upload_document(request)

    async def _upload_document(request: Request) -> dict:
        limit = settings.max_file_bytes
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > limit + 1024 * 1024:
            raise HTTPException(413, f"The file is larger than the {settings.max_file_mb} MB limit.")
        await ensure_space(int(declared) if declared and declared.isdigit() else 0)

        doc_id, doc_dir = store.create()
        part = doc_dir / UPLOAD_PART_NAME
        try:
            filename, size = await receive_upload(request.stream(), request.headers.get("content-type", ""), part, limit)
        except UploadError as exc:
            store.delete(doc_id)
            raise HTTPException(exc.status, exc.message) from None
        except BaseException:
            store.delete(doc_id)
            raise

        name = clean_display_name(filename)
        ext = file_extension(name)
        if ext not in EXTENSION_FORMATS:
            store.delete(doc_id)
            accepted = ", ".join(ACCEPTED_EXTENSIONS)
            raise HTTPException(415, f"Files of type {ext or '(no extension)'} are not supported. Accepted: {accepted}.")
        if size > settings.max_bytes_for(ext):
            store.delete(doc_id)
            raise HTTPException(413, size_limit_message(ext, size))
        src = doc_dir / f"original{ext}"
        part.replace(src)
        return await convert_and_register(request, doc_id, doc_dir, src, ext, name, size)

    def size_limit_message(ext: str, size: int) -> str:
        limit_mb = settings.max_bytes_for(ext) // (1024 * 1024)
        fmt = EXTENSION_FORMATS.get(ext)
        actual = f"{size / (1024 * 1024):.1f} MB"
        if fmt == "office":
            return (
                f"This {ext} document is {actual}; Word and other office documents are limited to {limit_mb} MB. "
                "Save it as PDF (usually much smaller) or split it, and upload that instead."
            )
        if fmt == "table":
            return (
                f"This {ext} spreadsheet is {actual}; spreadsheets are limited to {limit_mb} MB. "
                "Save only the sheets you need, or save them as CSV, and upload that instead."
            )
        return f"The file is larger than the {limit_mb} MB limit."

    @app.post("/api/documents/text", status_code=201)
    async def create_text_document(request: Request) -> dict:
        # A JSON body only: browsers cannot send application/json to another site without asking first (CORS).
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            raise HTTPException(415, "Send the text as JSON (Content-Type: application/json).")
        async with conversion_quota(request):
            return await _create_text_document(request)

    async def _create_text_document(request: Request) -> dict:
        limit = settings.max_file_bytes
        # JSON escaping can make the body several times larger than the text itself.
        body_limit = 6 * limit + 64 * 1024
        chunks: list[bytes] = []
        received = 0
        async for chunk in request.stream():
            received += len(chunk)
            if received > body_limit:
                raise HTTPException(413, f"The text is larger than the {settings.max_file_mb} MB limit.")
            chunks.append(chunk)
        try:
            body = TextDocumentBody.model_validate(json.loads(b"".join(chunks) or b"null"))
        except ValueError as exc:
            errors = exc.errors() if isinstance(exc, ValidationError) else [{"msg": "the body is not valid JSON"}]
            raise HTTPException(422, _validation_message(errors)) from None

        data = body.text.encode("utf-8", errors="replace")
        if len(data) > limit:
            raise HTTPException(413, f"The text is larger than the {settings.max_file_mb} MB limit.")
        if not body.text.strip():
            raise HTTPException(422, "The text is empty.")
        name = clean_display_name(body.name, default="Pasted text")
        await ensure_space(len(data))
        doc_id, doc_dir = store.create()
        src = doc_dir / "original.txt"
        src.write_bytes(data)
        return await convert_and_register(request, doc_id, doc_dir, src, ".txt", name, len(data))

    @app.post("/api/literature/search")
    async def literature_search(body: LiteratureSearchBody, request: Request) -> dict:
        """PubMed or PubMed Central search in Entrez syntax: 10 results per page (title, authors, journal, year)."""
        limit_rate(request, "literature")
        try:
            return await entrez_search(settings.entrez_url, body.db, body.term, body.start, settings.ncbi_api_key)
        except EntrezError as exc:
            raise HTTPException(exc.status, exc.message) from None

    @app.post("/api/literature/preview")
    async def literature_preview(body: LiteratureBody, request: Request) -> dict:
        """Title, authors, journal, year and abstract of one article, shown before it is added."""
        limit_rate(request, "literature")
        try:
            return await preview_article(settings.europepmc_url, body.id)
        except LiteratureError as exc:
            raise HTTPException(exc.status, exc.message) from None

    @app.post("/api/documents/literature", status_code=201)
    async def create_literature_document(body: LiteratureBody, request: Request) -> dict:
        """An article from Europe PMC (full text if open access, else title and abstract) as a new document."""
        async with conversion_quota(request):
            try:
                article = await fetch_article(settings.europepmc_url, body.id)
            except LiteratureError as exc:
                raise HTTPException(exc.status, exc.message) from None
            data = article.text.encode("utf-8", errors="replace")
            if len(data) > settings.max_file_bytes:
                raise HTTPException(413, f"The article is larger than the {settings.max_file_mb} MB limit.")
            name = clean_display_name(article.name, default="Article")
            await ensure_space(len(data))
            doc_id, doc_dir = store.create()
            src = doc_dir / "original.txt"
            src.write_bytes(data)
            info = await convert_and_register(request, doc_id, doc_dir, src, ".txt", name, len(data), article.warnings)
            return info

    @app.get("/api/documents/{doc_id}/pdf")
    async def get_document_pdf(doc_id: str) -> FileResponse:
        pdf = store.pdf_path(doc_id)
        if pdf is None:
            raise HTTPException(404, "This document does not exist or has expired. Please upload it again.")
        meta = store.read_meta(doc_id) or {}
        stem = Path(meta.get("name") or "document").stem or "document"
        disposition = f"inline; filename=\"document.pdf\"; filename*=UTF-8''{quote(stem + '.pdf')}"
        return FileResponse(
            pdf,
            media_type="application/pdf",
            # Not stored by the browser or proxies (documents can be confidential); the viewer loads it once.
            headers={"Content-Disposition": disposition, "Cache-Control": "private, no-store"},
        )

    @app.post("/api/documents/{doc_id}/annotated-pdf")
    async def annotated_pdf(doc_id: str, request: Request) -> Response:
        """The document's PDF with the given highlights written in as PDF annotations (built in the worker)."""
        limit_rate(request, "network")
        pdf = store.pdf_path(doc_id)
        if pdf is None:
            raise HTTPException(404, "This document does not exist or has expired. Please upload it again.")
        body = bytearray()
        async for chunk in request.stream():
            body += chunk
            if len(body) > 32 * 1024 * 1024:
                raise HTTPException(413, "Too many highlights to write into the PDF.")
        # The highlights are parsed by the sandboxed worker, not here. The temporary files (the highlights and a
        # copy of the PDF) count against the storage quota, and the worker shares the conversion slots, so
        # parallel requests queue instead of starting any number of PDF processes.
        await ensure_space(len(body) + pdf.stat().st_size)
        doc_dir = pdf.parent
        token = secrets.token_hex(6)  # concurrent requests for one document do not share files
        spec = doc_dir / f"highlights-{token}.json"
        out = doc_dir / f"annotated-{token}.pdf"
        cancel = threading.Event()

        async def watch_disconnect() -> None:
            while not cancel.is_set():
                if await request.is_disconnected():
                    cancel.set()
                    return
                await anyio.sleep(1)

        def build() -> bytes:
            with conversion_job(settings.convert_timeout_s, cancel):
                run_worker("annotate-pdf", [pdf.name, spec.name, out.name], doc_dir, settings.convert_timeout_s, "Writing the highlights")
            return out.read_bytes()

        try:
            async with conversion_slots:
                spec.write_bytes(bytes(body))
                del body
                watcher = asyncio.create_task(watch_disconnect())
                try:
                    data = await anyio.to_thread.run_sync(build)
                finally:
                    cancel.set()
                    watcher.cancel()
        except ConversionError as exc:
            raise HTTPException(exc.status, exc.message) from None
        finally:
            spec.unlink(missing_ok=True)
            out.unlink(missing_ok=True)
        meta = store.read_meta(doc_id) or {}
        stem = Path(meta.get("name") or "document").stem or "document"
        disposition = f"attachment; filename=\"annotated.pdf\"; filename*=UTF-8''{quote(stem + '_annotated.pdf')}"
        return Response(data, media_type="application/pdf", headers={"Content-Disposition": disposition, "Cache-Control": "no-store"})

    @app.delete("/api/documents/{doc_id}", status_code=204)
    async def delete_document(doc_id: str) -> Response:
        # Idempotent: deleting an expired document is not an error.
        await anyio.to_thread.run_sync(store.delete, doc_id)
        return Response(status_code=204)

    # ---- bundled examples ------------------------------------------------------------------------

    @app.get("/api/examples")
    async def get_examples() -> list[dict]:
        return await anyio.to_thread.run_sync(list_examples, settings.examples_dir, settings.converters)

    def find_example(file: str) -> Path:
        path = example_path(settings.examples_dir, file)
        if path is None:
            raise HTTPException(404, "There is no example file with this name.")
        return path

    @app.get("/api/examples/{file}")
    async def download_example(file: str) -> FileResponse:
        path = find_example(file)
        return FileResponse(
            path,
            media_type=media_type(file),
            filename=file,  # Content-Disposition: attachment
            headers={"Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff"},
        )

    @app.post("/api/examples/{file}/load", status_code=201)
    async def load_example(file: str, request: Request) -> dict:
        """Open an example as a new document, exactly as if it had been uploaded."""
        path = find_example(file)
        async with conversion_quota(request):
            return await _load_example(request, file, path)

    async def _load_example(request: Request, file: str, path: Path) -> dict:
        size = path.stat().st_size
        await ensure_space(size)
        ext = file_extension(file)
        doc_id, doc_dir = store.create()
        src = doc_dir / f"original{ext}"
        try:
            await anyio.to_thread.run_sync(shutil.copyfile, path, src)
        except BaseException:
            store.delete(doc_id)
            raise
        return await convert_and_register(request, doc_id, doc_dir, src, ext, file, size)

    # ---- annotation, names, Flame ----------------------------------------------------------------

    @app.post("/api/annotate")
    async def annotate(body: AnnotateBody, request: Request) -> dict:
        limit_rate(request, "annotate")
        if sum(len(p) for p in body.pages) > MAX_ANNOTATE_CHARS:
            raise HTTPException(
                413, f"Too much text in one request (at most {MAX_ANNOTATE_CHARS:,} characters); send fewer pages."
            )
        try:
            return await tagger.annotate(body.taxid, list(body.categories), body.pages, body.pageOffset)
        except TaggerError as exc:
            raise HTTPException(502, str(exc)) from None

    @app.post("/api/resolve")
    async def resolve(body: ResolveBody, request: Request) -> dict:
        limit_rate(request, "resolve")
        return {"proteins": await resolver.resolve(body.taxid, body.ids)}

    @app.post("/api/genes/map")
    async def map_gene_ids(body: GeneMapBody, request: Request) -> dict:
        """Entrez, UniProt and HGNC ids, symbols and (optionally) orthologs of genes, from g:Profiler."""
        limit_rate(request, "network")
        try:
            return await map_genes(settings.gprofiler_url, body.taxid, body.ids, body.ortholog_taxid)
        except GeneMapError as exc:
            raise HTTPException(exc.status, exc.message) from None

    @app.post("/api/network/known")
    async def known_associations(body: KnownBody, request: Request) -> dict:
        """Which links are known: STRING (gene–gene), DISEASES/TISSUES and JensenLab knowledge (others)."""
        limit_rate(request, "network")
        return await check_known([p.model_dump() for p in body.pairs], body.taxid, settings.string_url, settings.jensenlab_api_url)

    @app.post("/api/network/send")
    async def send_network(body: NetworkBody, request: Request) -> dict:
        """Store a co-occurrence network in NORMA or Arena3D; returns the link that opens it."""
        limit_rate(request, "network")
        base = settings.norma_url if body.tool == "norma" else settings.arena3d_url
        try:
            return await viz.send(
                body.tool, base, body.name, [n.model_dump() for n in body.nodes], [e.model_dump() for e in body.edges]
            )
        except viz.VizError as exc:
            raise HTTPException(exc.status, exc.message) from None

    @app.post("/api/flame")
    async def flame(body: FlameBody, request: Request) -> dict:
        limit_rate(request, "flame")
        try:
            payload = build_payload(body.organism, [item.model_dump() for item in body.lists], organisms_by_taxid())
            return await send_to_flame(settings.flame_url, payload, flame_hosts)
        except FlameError as exc:
            raise HTTPException(exc.status, exc.message) from None

    # ---- web app (single-page application) -------------------------------------------------------

    if static_root is not None and (static_root / "index.html").is_file():

        # HEAD too, for uptime monitors and proxies that probe the page (FileResponse omits the body).
        @app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
        async def web_app(full_path: str) -> Response:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(404, "Not found.")
            candidate = (static_root / full_path).resolve()
            if full_path and candidate.is_relative_to(static_root) and candidate.is_file():
                immutable = full_path.startswith("assets/")
                cache = "public, max-age=31536000, immutable" if immutable else "no-cache"
                return FileResponse(candidate, headers={"Cache-Control": cache})
            if "." in full_path.rsplit("/", 1)[-1]:
                raise HTTPException(404, "Not found.")  # a missing file, not an app route
            return FileResponse(static_root / "index.html", headers={"Cache-Control": "no-cache"})

    return app


app = create_app()
