"""OCR with RapidOCR 3 and PaddleOCR's PP-OCRv6 "small" models (ONNX Runtime, CPU, Apache-2.0).

Replaces OCRmyPDF/Tesseract; see docs/OCR_BENCHMARK.md for the comparison on gene-rich pathway maps.
PP-OCRv6 keeps the spaces between words even in small text, reads "BRCA1"/"IL-1" correctly (older models
read "BRCAl"/"IL-l") and keeps Greek letters ("NF-κB").

OnTheFly annotates the PDF's text layer and highlights the text-layer spans that pdf.js builds, so the
recognised text is written as *invisible* text placed over each word it was read from (RapidOCR returns a
box per word): font size from the box height, horizontal stretching to the box width, and a real space
between words so that the tagger sees word boundaries. pdf.js then puts its text spans where the words are.

Models (about 30 MB) are fetched once with `python -m onthefly.ocr --download` (the Docker image does this at
build time) into RapidOCR's package directory, or ONTHEFLY_OCR_MODEL_DIR. Their SHA-256 is checked against the
values pinned below; the server never downloads models while serving, and OCR is reported as unavailable when
a model is missing or does not match.

  - images (.png .jpg .bmp .tif, every TIFF page): a new PDF page per image, image + invisible text;
  - scanned PDFs (and PostScript without text): pages without text are rendered (pypdfium2), OCR'd, and an
    invisible-text overlay is merged onto the *original* page, which keeps its look.

These functions parse untrusted files: call them through worker.py (separate process, memory limit,
wall-clock timeout), never inside the server process.
"""

from __future__ import annotations

import hashlib
import io
import os
import re
from dataclasses import dataclass
from functools import lru_cache
from importlib.util import find_spec
from pathlib import Path

from fpdf import FPDF
from fpdf.enums import TextMode
from PIL import Image, ImageSequence

from .config import FONTS_DIR

# Lines recognised with less confidence than this are left out (mostly noise from drawings).
MIN_SCORE = 0.5
# Pillow refuses images with more pixels than this (decompression bombs); 60 MP ≈ A4 at 600 dpi.
MAX_PIXELS = 60_000_000
# Multi-page TIFFs and scanned PDFs: OCR at most this many pages, and at most this many pixels in all
# (about 75 A4 pages at 200 dpi); the rest of the document is kept without recognised text.
MAX_OCR_PAGES = 200
OCR_PIXEL_BUDGET = 300_000_000
# Scanned PDF pages are rendered at this resolution for OCR (the original page is kept).
RENDER_DPI = 200
# Resolution assumed for images without a usable one (screenshots, web images).
DEFAULT_DPI = 150
FONT = "ocr"

Image.MAX_IMAGE_PIXELS = MAX_PIXELS

_engine = None

# PP-OCRv6 "small" models of RapidOCR 3.10.0 (rapidocr/default_models.yaml): file name -> SHA-256.
MODELS = {
    "det": ("PP-OCRv6_det_small.onnx", "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f"),
    "rec": ("PP-OCRv6_rec_small.onnx", "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884"),
}
MODEL_URL = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/{kind}/{name}"
# ONNX Runtime threads per OCR process (at most 3 conversions run at once).
DEFAULT_THREADS = 2


class OcrError(Exception):
    """The image or scan cannot be read (HTTP 422)."""


@dataclass
class OcrWord:
    text: str
    # Box in image pixels.
    x0: float
    y0: float
    x1: float
    y1: float


@dataclass
class OcrLine:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    words: list[OcrWord]


def model_dir() -> Path | None:
    configured = os.environ.get("ONTHEFLY_OCR_MODEL_DIR", "").strip()
    if configured:
        return Path(configured)
    spec = find_spec("rapidocr")
    if spec is None or not spec.origin:
        return None
    return Path(spec.origin).parent / "models"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


@lru_cache(maxsize=4)
def _verified(path: Path, expected: str, size: int, mtime: float) -> bool:
    return _sha256(path) == expected


def models_ready() -> bool:
    """True when RapidOCR is installed and both model files are present with the pinned SHA-256."""
    root = model_dir()
    if root is None or find_spec("rapidocr") is None:
        return False
    for name, sha in MODELS.values():
        path = root / name
        if not path.is_file():
            return False
        st = path.stat()
        if not _verified(path, sha, st.st_size, st.st_mtime):
            return False
    return True


def _threads() -> int:
    try:
        return max(1, int(os.environ.get("ONTHEFLY_OCR_THREADS", "") or DEFAULT_THREADS))
    except ValueError:
        return DEFAULT_THREADS


def engine_params() -> dict:
    from rapidocr import LangDet, LangRec, ModelType, OCRVersion

    root = model_dir() or Path(".")
    return {
        "Global.use_cls": False,  # no PP-OCRv6 orientation model; pages are rendered upright
        "Det.model_path": str(root / MODELS["det"][0]),
        "Rec.model_path": str(root / MODELS["rec"][0]),
        "EngineConfig.onnxruntime.intra_op_num_threads": _threads(),
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
        "Det.ocr_version": OCRVersion.PPOCRV6,
        "Det.model_type": ModelType.SMALL,
        "Det.lang_type": LangDet.EN,
        "Rec.ocr_version": OCRVersion.PPOCRV6,
        "Rec.model_type": ModelType.SMALL,
        "Rec.lang_type": LangRec.EN,
    }


def _get_engine():
    global _engine
    if _engine is None:
        import logging

        from rapidocr import RapidOCR

        if not models_ready():
            raise OcrError("Text recognition is not available: the OCR models are missing or damaged.")
        logging.getLogger("RapidOCR").setLevel(logging.WARNING)
        _engine = RapidOCR(params=engine_params())
    return _engine


def _bbox(points) -> tuple[float, float, float, float]:
    xs = [float(p[0]) for p in points]
    ys = [float(p[1]) for p in points]
    return min(xs), min(ys), max(xs), max(ys)


def recognise(img: Image.Image) -> list[OcrLine]:
    """Text lines of an image with their words, in reading order (top to bottom, then left to right)."""
    import numpy as np

    rgb = flatten(img)
    out = _get_engine()(np.asarray(rgb)[:, :, ::-1], return_word_box=True)  # RapidOCR expects BGR
    boxes = out.boxes if out.boxes is not None else []
    txts = out.txts or ()
    scores = out.scores or ()
    word_results = getattr(out, "word_results", None) or ()
    lines = []
    for i, (box, text, score) in enumerate(zip(boxes, txts, scores)):
        text = re.sub(r"\s+", " ", str(text)).strip()
        if not text or float(score) < MIN_SCORE:
            continue
        x0, y0, x1, y1 = _bbox(box)
        words = []
        for item in word_results[i] if i < len(word_results) else ():
            wtext, _wscore, wbox = item
            wtext = str(wtext).strip()
            if wtext and wbox is not None:
                words.append(OcrWord(wtext, *_bbox(wbox)))
        if not words or " ".join(w.text for w in words).replace(" ", "") != text.replace(" ", ""):
            # No (consistent) word boxes: one "word" for the whole line.
            words = [OcrWord(text, x0, y0, x1, y1)]
        lines.append(OcrLine(text, x0, y0, x1, y1, words))
    lines.sort(key=lambda ln: (round(ln.y0 / 8), ln.x0))
    return lines


def flatten(img: Image.Image) -> Image.Image:
    """RGB on white (transparent images would otherwise turn black)."""
    if img.mode in ("RGBA", "LA", "PA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, "white")
        bg.paste(rgba, mask=rgba.split()[-1])
        return bg
    return img.convert("RGB")


def _new_pdf() -> FPDF:
    pdf = FPDF(unit="pt")
    pdf.set_auto_page_break(False)
    pdf.set_margins(0, 0, 0)
    pdf.add_font(FONT, "", str(FONTS_DIR / "DejaVuSans.ttf"))
    pdf.set_font(FONT, size=10)
    pdf.set_creator("OnTheFly (RapidOCR)")
    return pdf


def _put(pdf: FPDF, text: str, x: float, baseline: float, width: float, size: float) -> None:
    """Invisible `text` from x on `baseline`, stretched (or squeezed) to `width` points."""
    pdf.set_font(FONT, size=size)
    natural = pdf.get_string_width(text)
    if natural <= 0 or width <= 0:
        return
    pdf.set_stretching(max(10.0, min(1000.0, 100.0 * width / natural)))
    pdf.text(x, baseline, text)


def _write_text_layer(pdf: FPDF, lines: list[OcrLine], scale: float) -> None:
    """Invisible text over each recognised word; `scale` converts image pixels to points.

    Each word starts at its own box. Every word carries a trailing space: inside a line it is stretched up to the
    next word, so the page text reads "TP53 binds MDM2"; after a line's last word it keeps separate labels that sit
    on one row of a diagram apart ("APAF1 CYCS", not "APAF1CYCS"). Text extractors (pdf.js, PDFium, pypdf) drop
    separate invisible spaces, but never one inside a run.
    """
    with pdf.local_context(text_mode=TextMode.INVISIBLE):
        for ln in lines:
            height = (ln.y1 - ln.y0) * scale
            if height <= 0.5:
                continue
            size = max(1.0, height * 0.82)
            baseline = ln.y0 * scale + height * 0.8
            for i, w in enumerate(ln.words):
                x0 = w.x0 * scale
                if i + 1 < len(ln.words):
                    _put(pdf, w.text + " ", x0, baseline, max(0.5, ln.words[i + 1].x0 * scale - x0), size)
                else:
                    # The word keeps (about) its own width; the space reaches a little past the box.
                    _put(pdf, w.text + " ", x0, baseline, (w.x1 - w.x0) * scale + size * 0.3, size)
        pdf.set_stretching(100)


def _dpi_of(img: Image.Image) -> float:
    dpi = img.info.get("dpi")
    try:
        value = float(dpi[0]) if dpi else 0.0
    except (TypeError, ValueError, IndexError):
        value = 0.0
    return value if value >= 50 else DEFAULT_DPI


def ocr_image_to_pdf(src: Path, out_pdf: Path) -> dict:
    """Image (all TIFF pages) → PDF with the image and an invisible text layer. Returns {"lines", "pages"}."""
    try:
        img = Image.open(src)
    except Image.DecompressionBombError as exc:
        raise OcrError("The image is too large (too many pixels) to process.") from exc
    except OSError as exc:
        raise OcrError("The image cannot be read. It may be damaged.") from exc

    pdf = _new_pdf()
    total_lines = 0
    pages = 0
    pixels = 0
    truncated = False
    with img:
        for frame in ImageSequence.Iterator(img):
            if frame.width * frame.height > MAX_PIXELS:
                raise OcrError("The image is too large (too many pixels) to process.")
            pixels += frame.width * frame.height
            if pages >= MAX_OCR_PAGES or (pages > 0 and pixels > OCR_PIXEL_BUDGET):
                truncated = True
                break
            rgb = flatten(frame)
            dpi = _dpi_of(frame)
            scale = 72.0 / dpi
            w, h = rgb.width * scale, rgb.height * scale
            pdf.add_page(format=(w, h))
            # Embed losslessly as PNG (JPEG sources are kept as JPEG to avoid growing the file).
            buf = io.BytesIO()
            if (img.format or "").upper() == "JPEG":
                rgb.save(buf, "JPEG", quality=92)
            else:
                rgb.save(buf, "PNG", optimize=True)
            buf.seek(0)
            pdf.image(buf, x=0, y=0, w=w, h=h)
            lines = recognise(rgb)
            total_lines += len(lines)
            _write_text_layer(pdf, lines, scale)
            pages += 1
    if pages == 0:
        raise OcrError("The image has no pages.")
    pdf.output(str(out_pdf))
    return {"lines": total_lines, "pages": pages, "truncated": truncated}


def _page_has_text(page) -> bool:
    try:
        text = page.extract_text() or ""
    except Exception:  # noqa: BLE001 - unreadable text counts as no text
        return False
    return len(re.sub(r"\s", "", text)) >= 20


def ocr_pdf(in_pdf: Path, out_pdf: Path) -> dict:
    """Add an invisible OCR text layer to the pages of `in_pdf` that have no text.

    Returns {"ocr_pages", "pages", "truncated"}; truncated is true when MAX_OCR_PAGES or OCR_PIXEL_BUDGET
    stopped recognition before the last page.
    """
    from pypdf import PdfReader, PdfWriter, apply_configuration

    from .convert import PYPDF_LIMITS

    with apply_configuration(**PYPDF_LIMITS):
        return _ocr_pdf(in_pdf, out_pdf, PdfReader, PdfWriter)


def _ocr_pdf(in_pdf: Path, out_pdf: Path, PdfReader, PdfWriter) -> dict:  # noqa: N803 - classes passed in
    import pypdfium2 as pdfium

    reader = PdfReader(str(in_pdf), strict=False)
    writer = PdfWriter(clone_from=reader)
    doc = pdfium.PdfDocument(str(in_pdf))
    rendered = 0  # pages rendered for OCR, with or without recognised text
    ocr_pages = 0
    pixels = 0
    truncated = False
    try:
        for index, page in enumerate(writer.pages):
            if _page_has_text(reader.pages[index]):
                continue
            pdf_page = doc[index]
            page_w, page_h = pdf_page.get_size()
            scale = RENDER_DPI / 72.0
            if page_w * page_h * scale * scale > MAX_PIXELS:
                scale = (MAX_PIXELS / (page_w * page_h)) ** 0.5
            if rendered >= MAX_OCR_PAGES or (rendered > 0 and pixels + page_w * page_h * scale * scale > OCR_PIXEL_BUDGET):
                truncated = True
                break
            rendered += 1
            pixels += int(page_w * page_h * scale * scale)
            # pypdfium2 renders the page as shown (crop box, rotation applied); the overlay is drawn in that
            # displayed orientation, so its size comes from the rendered image, not from the unrotated page.
            bitmap = pdf_page.render(scale=scale)
            image = bitmap.to_pil()
            width_pt, height_pt = image.width / scale, image.height / scale
            lines = recognise(image)
            if not lines:
                continue
            overlay = _new_pdf()
            overlay.add_page(format=(width_pt, height_pt))
            _write_text_layer(overlay, lines, 1.0 / scale)
            layer = PdfReader(io.BytesIO(bytes(overlay.output()))).pages[0]
            box = page.cropbox
            rotation = int(page.get("/Rotate") or 0) % 360
            # The overlay was drawn in the displayed orientation: turn it back into the page's own space,
            # then move it to the crop box's corner.
            t = _unrotation(rotation, width_pt, height_pt).translate(float(box.left), float(box.bottom))
            page.merge_transformed_page(layer, t)
            ocr_pages += 1
    finally:
        doc.close()
    with open(out_pdf, "wb") as fh:
        writer.write(fh)
    return {"ocr_pages": ocr_pages, "pages": len(writer.pages), "truncated": truncated}


def download_models() -> None:
    """Fetch the OCR models (Docker build, or once after installing) and check their SHA-256."""
    import urllib.request

    root = model_dir()
    if root is None:
        raise SystemExit("RapidOCR is not installed (pip install rapidocr onnxruntime).")
    root.mkdir(parents=True, exist_ok=True)
    for kind, (name, sha) in MODELS.items():
        path = root / name
        if path.is_file() and _sha256(path) == sha:
            continue
        part = path.with_suffix(".part")
        with urllib.request.urlopen(MODEL_URL.format(kind=kind, name=name), timeout=120) as resp, part.open("wb") as fh:  # noqa: S310 - fixed https URL
            while block := resp.read(1 << 20):
                fh.write(block)
        if _sha256(part) != sha:
            part.unlink(missing_ok=True)
            raise SystemExit(f"{name}: the downloaded file does not have the expected SHA-256; not installed.")
        part.replace(path)
    _verified.cache_clear()
    recognise(Image.new("RGB", (64, 32), "white"))


def _unrotation(rotation: int, w: float, h: float):
    """Map overlay coordinates (displayed orientation, w × h points) to the page's unrotated space.

    /Rotate turns the page clockwise for display; e.g. for 90° a page point (x, y) is shown at
    (y, page_width − x), so x = h − v, y = u for an overlay point (u, v).
    """
    from pypdf import Transformation

    if rotation == 90:
        return Transformation().rotate(90).translate(h, 0)
    if rotation == 180:
        return Transformation().rotate(180).translate(w, h)
    if rotation == 270:
        return Transformation().rotate(270).translate(0, w)
    return Transformation()


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["--download"]:
        download_models()
        print("RapidOCR models are ready.")
