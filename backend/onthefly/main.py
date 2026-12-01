"""OnTheFly 3.0 REST API (docs/ARCHITECTURE.md) and, when built, the web app.

Run: cd backend && uv run uvicorn onthefly.main:app --port 8080
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
from pathlib import Path
from typing import Literal
from urllib.parse import quote

import anyio
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, ValidationError

from .config import ACCEPTED_EXTENSIONS, EXTENSION_FORMATS, VERSION, Settings, load_organisms, organisms_by_taxid
from .convert import ConversionError, convert
from .flame import FlameError, build_payload, send_to_flame
from .resolve import StringResolver
from .storage import UPLOAD_PART_NAME, DocumentStore, UploadError, clean_display_name, file_extension, receive_upload
from .tagger import TaggerClient, TaggerError

log = logging.getLogger("onthefly")

CategoryKey = Literal[
    "protein", "chemical", "organism", "go_bp", "go_cc", "go_mf", "tissue", "disease",
    "environment", "apo", "fypo", "mpheno", "nbo", "mammalian_phenotype",
]  # fmt: skip

MAX_PAGES = 5_000
MAX_ANNOTATE_CHARS = 20_000_000
MAX_RESOLVE_IDS = 20_000
CONCURRENT_CONVERSIONS = 3


# ---------------------------------------------------------------------------------------------------
# Request bodies (frontend/src/types.ts)
# ---------------------------------------------------------------------------------------------------


class AnnotateBody(BaseModel):
    taxid: int = Field(gt=0)
    categories: list[CategoryKey]
    pages: list[str] = Field(max_length=MAX_PAGES)


class TextDocumentBody(BaseModel):
    name: str | None = None
    text: str


class ResolveBody(BaseModel):
    taxid: int = Field(gt=0)
    ids: list[str] = Field(max_length=MAX_RESOLVE_IDS)


class FlameListBody(BaseModel):
    name: str = ""
    genes: list[str]


class FlameBody(BaseModel):
    organism: int
    lists: list[FlameListBody] = Field(max_length=100)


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
    tagger = TaggerClient(settings.tagger_url)
    resolver = StringResolver(settings.string_url)
    conversion_slots = anyio.CapacityLimiter(CONCURRENT_CONVERSIONS)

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

    app = FastAPI(title="OnTheFly", version=VERSION, lifespan=lifespan, docs_url="/api/docs", redoc_url=None,
                  openapi_url="/api/openapi.json")
    app.state.settings = settings
    app.state.store = store
    app.state.tagger = tagger
    app.state.resolver = resolver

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
            "maxFiles": settings.max_files,
            "acceptedExtensions": ACCEPTED_EXTENSIONS,
            "converters": {"libreoffice": conv.libreoffice, "ocr": conv.ocr, "ghostscript": conv.ghostscript},
            "flameUrl": settings.flame_url,
            "taggerUrl": settings.tagger_url,
            "version": VERSION,
        }

    @app.get("/api/organisms")
    async def get_organisms() -> list[dict]:
        return load_organisms()

    # ---- documents -----------------------------------------------------------------------------

    async def convert_and_register(doc_id: str, doc_dir: Path, src: Path, ext: str, name: str, size: int) -> dict:
        """Convert a stored original to PDF and write its metadata; removes the document on failure."""
        try:
            async with conversion_slots:
                result = await anyio.to_thread.run_sync(
                    convert, src, ext, doc_dir, settings.converters, settings.convert_timeout_s
                )
        except ConversionError as exc:
            store.delete(doc_id)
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
            "warnings": result.warnings,
        }
        store.write_meta(doc_id, {**info, "created": time.time()})
        return info

    @app.post("/api/documents", status_code=201)
    async def upload_document(request: Request) -> dict:
        limit = settings.max_file_bytes
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > limit + 1024 * 1024:
            raise HTTPException(413, f"The file is larger than the {settings.max_file_mb} MB limit.")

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
        src = doc_dir / f"original{ext}"
        part.replace(src)
        return await convert_and_register(doc_id, doc_dir, src, ext, name, size)

    @app.post("/api/documents/text", status_code=201)
    async def create_text_document(request: Request) -> dict:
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
        doc_id, doc_dir = store.create()
        src = doc_dir / "original.txt"
        src.write_bytes(data)
        return await convert_and_register(doc_id, doc_dir, src, ".txt", name, len(data))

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
            headers={"Content-Disposition": disposition, "Cache-Control": "private, max-age=3600"},
        )

    @app.delete("/api/documents/{doc_id}", status_code=204)
    async def delete_document(doc_id: str) -> Response:
        # Idempotent: deleting an expired document is not an error.
        await anyio.to_thread.run_sync(store.delete, doc_id)
        return Response(status_code=204)

    # ---- annotation, names, Flame ----------------------------------------------------------------

    @app.post("/api/annotate")
    async def annotate(body: AnnotateBody) -> dict:
        if sum(len(p) for p in body.pages) > MAX_ANNOTATE_CHARS:
            raise HTTPException(413, "The document is too long to annotate.")
        try:
            return await tagger.annotate(body.taxid, list(body.categories), body.pages)
        except TaggerError as exc:
            raise HTTPException(502, str(exc)) from None

    @app.post("/api/resolve")
    async def resolve(body: ResolveBody) -> dict:
        return {"proteins": await resolver.resolve(body.taxid, body.ids)}

    @app.post("/api/flame")
    async def flame(body: FlameBody) -> dict:
        try:
            payload = build_payload(body.organism, [item.model_dump() for item in body.lists], organisms_by_taxid())
            return await send_to_flame(settings.flame_url, payload)
        except FlameError as exc:
            raise HTTPException(exc.status, exc.message) from None

    # ---- web app (single-page application) -------------------------------------------------------

    static_root = settings.static_dir.resolve() if settings.static_dir else None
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
