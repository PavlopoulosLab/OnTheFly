"""The document's PDF with its entity highlights as real PDF annotations (/Highlight with QuadPoints).

The browser knows where every match is on the page (pdf.js text positions, in PDF user space) and sends the
quads; this module writes them into a copy of the stored PDF. It parses the PDF, so it runs in the worker
process (worker.py task "annotate-pdf") with the pypdf limits, never in the server process.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

MAX_ANNOTATIONS = 50_000
MAX_QUADS = 20
COLOR_RE = re.compile(r"^#?([0-9a-fA-F]{6})$")


class AnnotateError(Exception):
    pass


def _clean(text: object, limit: int) -> str:
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", str(text or ""))[:limit]


def annotate_pdf(src: Path, spec_path: Path, out: Path) -> dict:
    """Writes `out`: `src` with the highlights described in the JSON file `spec_path`. Returns {"annotations"}."""
    from pypdf import PdfReader, PdfWriter, apply_configuration
    from pypdf.annotations import Highlight
    from pypdf.generic import ArrayObject, FloatObject, NameObject, TextStringObject

    from .convert import PYPDF_LIMITS

    try:
        spec = json.loads(spec_path.read_text(encoding="utf-8"))
    except (ValueError, RecursionError):
        raise AnnotateError("The highlights are not valid JSON.") from None
    items = spec.get("annotations") if isinstance(spec, dict) else None
    if not isinstance(items, list):
        raise AnnotateError("No annotations were given.")
    if len(items) > MAX_ANNOTATIONS:
        raise AnnotateError(f"Too many annotations (at most {MAX_ANNOTATIONS:,}).")
    with apply_configuration(**PYPDF_LIMITS):
        reader = PdfReader(str(src), strict=False)
        # PDFs protected by an owner password only (permissions) open with an empty user password, like in the
        # viewer; the annotated copy is written without encryption. A user password cannot be supplied here.
        if reader.is_encrypted and not reader.decrypt(""):
            raise AnnotateError("The PDF is protected by a password.")
        writer = PdfWriter(clone_from=reader)
        pages = len(writer.pages)
        written = 0
        for item in items:
            if not isinstance(item, dict):
                continue
            page = item.get("page")
            quads = item.get("quads")
            if not isinstance(page, int) or not 0 <= page < pages or not isinstance(quads, list) or not quads:
                continue
            flat: list[float] = []
            for q in quads[:MAX_QUADS]:
                if isinstance(q, list) and len(q) == 8 and all(isinstance(v, (int, float)) for v in q):
                    flat.extend(float(v) for v in q)
            if not flat:
                continue
            xs, ys = flat[0::2], flat[1::2]
            m = COLOR_RE.match(str(item.get("color") or ""))
            annot = Highlight(
                rect=(min(xs), min(ys), max(xs), max(ys)),
                quad_points=ArrayObject(FloatObject(round(v, 3)) for v in flat),
                highlight_color=(m.group(1) if m else "ffeb3b").lower(),
                printing=True,
            )
            annot[NameObject("/T")] = TextStringObject(_clean(item.get("title"), 200))
            annot[NameObject("/Contents")] = TextStringObject(_clean(item.get("contents"), 1000))
            annot[NameObject("/CA")] = FloatObject(0.45)
            writer.add_annotation(page_number=page, annotation=annot)
            written += 1
        writer.add_metadata({"/Producer": "OnTheFly (entity highlights)"})
        with open(out, "wb") as fh:
            writer.write(fh)
    return {"annotations": written}
