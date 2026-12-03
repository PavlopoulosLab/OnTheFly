"""Isolated worker for parsing untrusted files: python -P -m onthefly.worker <task> <args...>

Reading PDFs (pypdf) and spreadsheets (python-calamine) can be made to use a lot of memory or time by a
small crafted file. The server therefore runs these steps in a separate process (convert.run_worker)
with a wall-clock timeout, and the worker limits its own address space (RLIMIT_AS, where the OS
supports it; ONTHEFLY_WORKER_MEMORY_MB, default 2048) before touching the file.

Tasks (paths are relative to the working directory, which is the document's own directory):
  inspect-pdf <pdf>             -> {"ok": true, "pages": int, "has_text": bool, "warnings": [str]}
  spreadsheet <source> <pdf>    -> {"ok": true, "warnings": [str], "sections": [DocumentSection]}
  ocr-image <image> <pdf>       -> {"ok": true, "lines": int, "pages": int}      (RapidOCR, see ocr.py)
  ocr-pdf <in.pdf> <out.pdf>    -> {"ok": true, "ocr_pages": int, "pages": int}
  annotate-pdf <pdf> <spec.json> <out.pdf> -> {"ok": true, "annotations": int}  (pdf_annotate.py)
Failures print {"ok": false, "status": int, "message": str} (messages are safe to show to users).
Exactly one JSON object is printed, on the last line of stdout.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from pathlib import Path

DEFAULT_MEMORY_MB = 2048


def limit_memory() -> None:
    try:
        import resource

        megabytes = int(os.environ.get("ONTHEFLY_WORKER_MEMORY_MB", "") or DEFAULT_MEMORY_MB)
        limit = max(256, megabytes) * 1024 * 1024
        _soft, hard = resource.getrlimit(resource.RLIMIT_AS)
        if hard != resource.RLIM_INFINITY:
            limit = min(limit, hard)
        resource.setrlimit(resource.RLIMIT_AS, (limit, hard))
    except (ImportError, ValueError, OSError):
        pass  # not supported here (e.g. macOS); the parent's timeout still applies


def _run_task(task: str, args: list[str]) -> dict:
    from .convert import ConversionError, inspect_pdf

    try:
        if task == "inspect-pdf" and len(args) == 1:
            check = inspect_pdf(Path(args[0]))
            return {"ok": True, "pages": check.pages, "has_text": check.has_text, "warnings": check.warnings}
        if task == "spreadsheet" and len(args) == 2:
            from .sheets import SpreadsheetError, render_workbook_pdf

            try:
                warnings, sections = render_workbook_pdf(Path(args[0]), Path(args[1]))
            except SpreadsheetError as exc:
                return {"ok": False, "status": 422, "message": str(exc)}
            return {"ok": True, "warnings": warnings, "sections": sections}
        if task in ("ocr-image", "ocr-pdf") and len(args) == 2:
            from .ocr import OcrError, ocr_image_to_pdf, ocr_pdf

            try:
                if task == "ocr-image":
                    return {"ok": True, **ocr_image_to_pdf(Path(args[0]), Path(args[1]))}
                return {"ok": True, **ocr_pdf(Path(args[0]), Path(args[1]))}
            except OcrError as exc:
                return {"ok": False, "status": 422, "message": str(exc)}
        if task == "annotate-pdf" and len(args) == 3:
            from .pdf_annotate import AnnotateError, annotate_pdf

            try:
                return {"ok": True, **annotate_pdf(Path(args[0]), Path(args[1]), Path(args[2]))}
            except AnnotateError as exc:
                return {"ok": False, "status": 422, "message": str(exc)}
    except ConversionError as exc:
        return {"ok": False, "status": exc.status, "message": exc.message}
    except MemoryError:
        return {"ok": False, "status": 422, "message": "The file needs too much memory to process."}
    return {"ok": False, "status": 500, "message": f"unknown worker task {task!r}"}


def main(argv: list[str]) -> int:
    limit_memory()
    if not argv:
        print(json.dumps({"ok": False, "status": 500, "message": "no task given"}))
        return 2
    try:
        result = _run_task(argv[0], argv[1:])
    except Exception:
        traceback.print_exc(file=sys.stderr)  # logged by the server, never shown to users
        result = {"ok": False, "status": 422, "message": "The file could not be processed. It may be damaged."}
    sys.stdout.write("\n" + json.dumps(result, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
