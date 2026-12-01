"""OCR with RapidOCR (onthefly/ocr.py), end to end through convert() and the worker process."""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from fpdf import FPDF
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader, PdfWriter

from onthefly.config import FONTS_DIR, Converters
from onthefly import ocr
from onthefly.convert import OCR_WARNING, ConversionError, convert

pytest.importorskip("rapidocr")

OCR = Converters(soffice=None, gs=None, rapidocr=True)
GENES = ["TP53", "MDM2", "CDKN1A", "BRCA1"]


def text_image(lines: list[str], size=(1800, 520), font_px=56) -> Image.Image:
    img = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(str(FONTS_DIR / "DejaVuSans.ttf"), font_px)
    for i, line in enumerate(lines):
        draw.text((80, 60 + i * (font_px + 50)), line, fill="black", font=font)
    return img


def text_positions(pdf_path: Path) -> list[tuple[str, float, float]]:
    """(text, x, y-from-top) of every text run on page 1, in points."""
    page = PdfReader(str(pdf_path)).pages[0]
    height = float(page.mediabox.height)
    runs: list[tuple[str, float, float]] = []

    def visit(text, cm, tm, _font, _size):
        if text.strip():
            x = tm[4] * cm[0] + cm[4]
            y = tm[5] * cm[3] + cm[5]
            runs.append((text.strip(), x, height - y))

    page.extract_text(visitor_text=visit)
    return runs


def test_image_gets_a_text_layer_where_the_words_are(tmp_path: Path):
    src = tmp_path / "original.png"
    text_image(["TP53 binds MDM2 and CDKN1A", "BRCA1 repairs DNA"]).save(src, dpi=(300, 300))
    result = convert(src, ".png", tmp_path, OCR, timeout=120)
    assert OCR_WARNING in result.warnings
    text = PdfReader(str(result.pdf_path)).pages[0].extract_text()
    for gene in GENES:
        assert gene in text
    # The line "BRCA1 repairs DNA" was drawn at x = 80 px, y ≈ 166-222 px (300 dpi → × 0.24 pt/px).
    runs = text_positions(result.pdf_path)
    brca = next(r for r in runs if r[0].startswith("BRCA1"))
    assert abs(brca[1] - 80 * 0.24) < 6
    assert 166 * 0.24 - 4 < brca[2] < 230 * 0.24 + 4
    # The page has the size of the image and still shows it.
    page = PdfReader(str(result.pdf_path)).pages[0]
    assert abs(float(page.mediabox.width) - 1800 * 0.24) < 1
    assert "/Image" in str(page["/Resources"]["/XObject"][next(iter(page["/Resources"]["/XObject"]))]["/Subtype"])


def test_image_without_dpi_and_jpeg(tmp_path: Path):
    src = tmp_path / "original.jpg"
    text_image(["Aspirin inhibits PTGS2"]).save(src, "JPEG", quality=90)
    result = convert(src, ".jpg", tmp_path, OCR, timeout=120)
    text = PdfReader(str(result.pdf_path)).pages[0].extract_text()
    assert "PTGS2" in text and "Aspirin" in text


def test_image_without_text_warns(tmp_path: Path):
    src = tmp_path / "original.png"
    Image.new("RGB", (800, 600), "white").save(src)
    result = convert(src, ".png", tmp_path, OCR, timeout=120)
    assert any("No text was recognised" in w for w in result.warnings)


def test_multipage_tiff_gives_one_pdf_page_per_tiff_page(tmp_path: Path):
    src = tmp_path / "original.tif"
    first = text_image(["TP53 page one"])
    second = text_image(["MDM2 page two"])
    first.save(src, save_all=True, append_images=[second], dpi=(300, 300))
    result = convert(src, ".tif", tmp_path, OCR, timeout=120)
    reader = PdfReader(str(result.pdf_path))
    assert len(reader.pages) == 2
    assert "TP53" in reader.pages[0].extract_text()
    assert "MDM2" in reader.pages[1].extract_text()


def scanned_pdf(path: Path, rotate: int = 0) -> None:
    """A PDF whose only page is a picture of text (a scan): no text layer."""
    buf = io.BytesIO()
    text_image(["TP53 binds MDM2 and CDKN1A", "BRCA1 repairs DNA"]).save(buf, "PNG")
    buf.seek(0)
    pdf = FPDF(unit="pt", format=(432, 125))
    pdf.add_page()
    pdf.image(buf, x=0, y=0, w=432, h=125)
    pdf.output(str(path))
    if rotate:
        writer = PdfWriter(clone_from=PdfReader(str(path)))
        writer.pages[0].rotate(rotate)
        writer.write(str(path))


def test_scanned_pdf_gets_an_invisible_text_layer_and_keeps_its_page(tmp_path: Path):
    src = tmp_path / "original.pdf"
    scanned_pdf(src)
    assert not (PdfReader(str(src)).pages[0].extract_text() or "").strip()
    result = convert(src, ".pdf", tmp_path, OCR, timeout=120)
    assert OCR_WARNING in result.warnings
    page = PdfReader(str(result.pdf_path)).pages[0]
    assert all(g in page.extract_text() for g in GENES)
    assert float(page.mediabox.width) == pytest.approx(432)
    assert "/XObject" in page["/Resources"]  # the scanned picture is still there


def realistic_rotated_scan(path: Path, rot: int) -> tuple[float, float]:
    """A scan that *displays* upright: content stored turned by `rot`° counter-clockwise, /Rotate = rot.

    (Phone scans are often stored like this.) Returns the unrotated page size.
    """
    img = text_image(["TP53 binds MDM2 and CDKN1A", "BRCA1 repairs DNA"]).rotate(rot, expand=True)
    w, h = (432, 125) if rot in (0, 180) else (125, 432)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    buf.seek(0)
    pdf = FPDF(unit="pt", format=(w, h))
    pdf.add_page()
    pdf.image(buf, x=0, y=0, w=w, h=h)
    pdf.output(str(path))
    if rot:
        writer = PdfWriter(clone_from=PdfReader(str(path)))
        writer.pages[0].rotate(rot)
        writer.write(str(path))
    return w, h


def displayed_position(pdf: Path, word: str, rot: int, wp: float, hp: float) -> tuple[float, float]:
    """Where `word` starts on the page as displayed (origin bottom-left), from its position in page space."""
    page = PdfReader(str(pdf)).pages[0]
    runs = []

    def visit(text, cm, tm, _font, _size):
        if text.strip():
            runs.append((text.strip(), tm[4] * cm[0] + tm[5] * cm[2] + cm[4], tm[4] * cm[1] + tm[5] * cm[3] + cm[5]))

    page.extract_text(visitor_text=visit)
    _, x, y = next(r for r in runs if r[0].startswith(word))
    return {0: (x, y), 90: (y, wp - x), 180: (wp - x, hp - y), 270: (hp - y, x)}[rot]


@pytest.mark.parametrize("rot", [90, 180, 270])
def test_rotated_scan_text_lands_where_it_is_shown(tmp_path: Path, rot: int):
    ref_dir = tmp_path / "ref"
    ref_dir.mkdir()
    realistic_rotated_scan(ref_dir / "original.pdf", 0)
    ref = convert(ref_dir / "original.pdf", ".pdf", ref_dir, OCR, timeout=120)
    expected = displayed_position(ref.pdf_path, "MDM2", 0, 432, 125)

    wp, hp = realistic_rotated_scan(tmp_path / "original.pdf", rot)
    result = convert(tmp_path / "original.pdf", ".pdf", tmp_path, OCR, timeout=120)
    text = PdfReader(str(result.pdf_path)).pages[0].extract_text()
    assert "TP53 binds MDM2 and CDKN1A" in text and "BRCA1" in text
    got = displayed_position(result.pdf_path, "MDM2", rot, wp, hp)
    assert got == pytest.approx(expected, abs=3)


def test_words_keep_their_spaces(tmp_path: Path):
    """Older models (PP-OCRv4) dropped spaces in small text ("TP53bindsMDM2"); the tagger needs them."""
    src = tmp_path / "original.png"
    text_image(["TP53 binds MDM2 and CDKN1A"], size=(900, 120), font_px=28).save(src, dpi=(150, 150))
    result = convert(src, ".png", tmp_path, OCR, timeout=120)
    assert "TP53 binds MDM2 and CDKN1A" in PdfReader(str(result.pdf_path)).pages[0].extract_text()


def test_pdf_with_text_is_not_ocred(tmp_path: Path):
    src = tmp_path / "original.pdf"
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("helvetica", size=12)
    pdf.cell(text="TP53 regulates MDM2 in this text PDF, which already has a text layer of its own.")
    pdf.output(str(src))
    result = convert(src, ".pdf", tmp_path, OCR, timeout=120)
    assert OCR_WARNING not in result.warnings


def test_decompression_bomb_is_refused(tmp_path: Path):
    src = tmp_path / "original.png"
    Image.new("1", (12000, 12000), 1).save(src)  # 144 megapixels in a tiny file
    with pytest.raises(ConversionError) as err:
        convert(src, ".png", tmp_path, OCR, timeout=120)
    assert err.value.status == 422
    assert "too large" in err.value.message


def test_separate_labels_on_one_row_stay_apart(tmp_path: Path):
    """Diagram labels side by side must not run together ("APAF1CYCS"): the tagger would miss both genes."""
    img = Image.new("RGB", (1400, 200), "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(str(FONTS_DIR / "DejaVuSans.ttf"), 44)
    for x, label in [(60, "APAF1"), (420, "CYCS"), (760, "CASP8"), (1100, "PIDD")]:
        draw.rectangle([x - 12, 60, x + 230, 130], outline="black", width=3)
        draw.text((x, 70), label, fill="black", font=font)
    src = tmp_path / "original.png"
    img.save(src, dpi=(300, 300))
    result = convert(src, ".png", tmp_path, OCR, timeout=120)
    words = PdfReader(str(result.pdf_path)).pages[0].extract_text().split()
    for label in ["APAF1", "CYCS", "CASP8", "PIDD"]:
        assert label in words


def test_blank_pages_count_towards_the_ocr_page_cap(tmp_path, monkeypatch):
    from pypdf import PdfWriter

    writer = PdfWriter()
    for _ in range(5):
        writer.add_blank_page(width=200, height=200)
    src = tmp_path / "blank.pdf"
    with src.open("wb") as fh:
        writer.write(fh)
    monkeypatch.setattr(ocr, "MAX_OCR_PAGES", 2)
    calls = []
    monkeypatch.setattr(ocr, "recognise", lambda img: calls.append(1) or [])
    result = ocr.ocr_pdf(src, tmp_path / "out.pdf")
    assert len(calls) == 2
    assert result == {"ocr_pages": 0, "pages": 5, "truncated": True}


def test_ocr_needs_verified_models(tmp_path, monkeypatch):
    monkeypatch.setenv("ONTHEFLY_OCR_MODEL_DIR", str(tmp_path))
    assert not ocr.models_ready()
    for name, _sha in ocr.MODELS.values():
        (tmp_path / name).write_bytes(b"not the model")
    assert not ocr.models_ready()
