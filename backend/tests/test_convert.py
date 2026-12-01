"""Conversion of text formats to PDF, PDF checks, sniffing, encodings and missing converters."""

from __future__ import annotations

import io
import re
import struct
import zlib
from pathlib import Path

import pytest
from pypdf import PdfReader, PdfWriter

from onthefly.convert import (
    ConversionError,
    check_content,
    convert,
    decode_text,
    image_dpi,
    pretty_xml,
)

from .conftest import EXAMPLES, NO_CONVERTERS


def pdf_text(path: Path) -> str:
    return "\n".join(page.extract_text() or "" for page in PdfReader(str(path)).pages)


def words(text: str) -> set[str]:
    return set(re.findall(r"[A-Za-z][A-Za-z0-9_-]{2,}", text))


def run_convert(tmp_path: Path, name: str, data: bytes):
    ext = Path(name).suffix.lower()
    src = tmp_path / f"original{ext}"
    src.write_bytes(data)
    return convert(src, ext, tmp_path, NO_CONVERTERS, 30)


# ---- flat text, tables, XML ---------------------------------------------------------------------


def test_txt_example(tmp_path):
    data = (EXAMPLES / "example_txt.txt").read_bytes()
    result = run_convert(tmp_path, "a.txt", data)
    assert result.source_format == "text"
    assert result.pdf_path == tmp_path / "document.pdf"
    extracted = pdf_text(result.pdf_path)
    missing = words(decode_text(data)) - words(extracted)
    assert not missing


@pytest.mark.parametrize("name", ["example_comma_delimited.csv", "example_tab_delimited.tsv"])
def test_csv_tsv_examples_as_tables(tmp_path, name):
    data = (EXAMPLES / name).read_bytes()
    result = run_convert(tmp_path, name, data)
    assert result.source_format == "text"
    extracted = pdf_text(result.pdf_path)
    # Cell contents and the header survive (headers are not broken inside words).
    assert {"chromosome", "gene_name", "IL32", "ENSG00000008517", "protein_coding"} <= words(extracted)
    assert not words(decode_text(data)) - words(extracted)


def test_wide_csv_is_split_into_column_bands(tmp_path):
    header = ",".join(f"col{i}" for i in range(30))
    rows = "\n".join(",".join(f"gene{r}x{c}" for c in range(30)) for r in range(5))
    result = run_convert(tmp_path, "wide.csv", (header + "\n" + rows).encode())
    extracted = pdf_text(result.pdf_path)
    assert "Columns 1-14 of 30" in extracted
    assert {"col0", "col29", "gene0x0", "gene4x29"} <= words(extracted)


def test_csv_with_long_cells_and_ragged_rows(tmp_path):
    long_cell = "TP53 " * 2000
    data = f'name,description\nBRCA1,"{long_cell}"\nEGFR\n'.encode()
    result = run_convert(tmp_path, "long.csv", data)
    extracted = pdf_text(result.pdf_path)
    assert {"BRCA1", "EGFR", "TP53"} <= words(extracted)


def test_xml_is_pretty_printed(tmp_path):
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        "<!-- proteins --><gene id=\"7157\"><name>TP53</name><desc>tumour suppressor &amp; transcription factor</desc>"
        "</gene></rdf:RDF>"
    )
    pretty, ok = pretty_xml(xml)
    assert ok
    assert pretty.splitlines()[0] == '<?xml version="1.0" encoding="UTF-8"?>'
    assert "<rdf:RDF" in pretty and "<!-- proteins -->" in pretty
    assert "    <name>TP53</name>" in pretty
    result = run_convert(tmp_path, "a.xml", xml.encode())
    assert result.source_format == "xml" and result.warnings == []
    assert {"TP53", "tumour", "suppressor", "transcription", "rdf"} <= words(pdf_text(result.pdf_path))


def test_malformed_xml_is_shown_as_text(tmp_path):
    result = run_convert(tmp_path, "bad.xml", b"<a><b>BRCA1</a>")
    assert result.warnings == ["The XML is not well-formed; it is shown as plain text."]
    assert "BRCA1" in pdf_text(result.pdf_path)


def test_unicode_text_renders(tmp_path):
    text = "Café α-synuclein β-catenin — naïve T cells, 5 µM IL-6 → STAT3\n"
    result = run_convert(tmp_path, "u.txt", text.encode("utf-8"))
    extracted = pdf_text(result.pdf_path)
    for word in ["Café", "α-synuclein", "β-catenin", "naïve", "STAT3"]:
        assert word in extracted


def test_preformatted_text_keeps_columns(tmp_path):
    text = "gene\tlog2FC\tpvalue\nTP53\t2.5\t0.001\nBRCA1\t-1.2\t0.03\n"
    result = run_convert(tmp_path, "t.txt", text.encode())
    extracted = pdf_text(result.pdf_path)
    assert {"gene", "log2FC", "TP53", "BRCA1"} <= words(extracted)


def test_form_feed_starts_a_new_page(tmp_path):
    result = run_convert(tmp_path, "ff.txt", b"page one TP53\fpage two BRCA1")
    pages = PdfReader(str(result.pdf_path)).pages
    assert len(pages) == 2
    assert "BRCA1" in pages[1].extract_text()


# ---- encodings ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "data",
    [
        "naïve TP53 café".encode("utf-8"),
        "naïve TP53 café".encode("utf-8-sig"),
        "naïve TP53 café".encode("utf-16"),  # with BOM
        "naïve TP53 café".encode("utf-16-le"),  # without BOM
        "naïve TP53 café".encode("cp1252"),
        "naïve TP53 café".encode("latin-1"),
    ],
)
def test_decode_text_encodings(data):
    assert decode_text(data) == "naïve TP53 café"


def test_decode_text_normalises_newlines_and_controls():
    assert decode_text(b"a\r\nb\rc\x00d\x07e\tf\x0cg") == "a\nb\ncd" + "e\tf\x0cg"


def test_cp1252_specific_characters():
    assert decode_text("“quoted” – dash".encode("cp1252")) == "“quoted” – dash"


def test_utf16_text_file_converts(tmp_path):
    result = run_convert(tmp_path, "w.txt", "BRCA1 and TP53\n".encode("utf-16"))
    assert {"BRCA1", "TP53"} <= words(pdf_text(result.pdf_path))


# ---- PDFs ---------------------------------------------------------------------------------------


def test_pdf_passthrough(tmp_path):
    data = (EXAMPLES / "pdf_file_1.pdf").read_bytes()
    result = run_convert(tmp_path, "paper.pdf", data)
    assert result.source_format == "pdf"
    assert result.warnings == []
    assert result.pdf_path.read_bytes() == data
    assert "IFP35" in pdf_text(result.pdf_path)


def test_damaged_pdf_is_rejected(tmp_path):
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, "bad.pdf", b"%PDF-1.4\nthis is not really a pdf\n%%EOF")
    assert err.value.status == 422


def test_password_protected_pdf_is_rejected(tmp_path):
    writer = PdfWriter()
    writer.add_blank_page(200, 200)
    writer.encrypt("secret", algorithm="RC4-128")
    buf = io.BytesIO()
    writer.write(buf)
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, "locked.pdf", buf.getvalue())
    assert err.value.status == 422
    assert "password" in err.value.message


def test_pdf_without_text_warns_when_ocr_is_missing(tmp_path):
    writer = PdfWriter()
    writer.add_blank_page(200, 200)
    buf = io.BytesIO()
    writer.write(buf)
    result = run_convert(tmp_path, "scan.pdf", buf.getvalue())
    assert len(result.warnings) == 1 and "no text layer" in result.warnings[0]


# ---- sniffing and missing converters --------------------------------------------------------------


@pytest.mark.parametrize(
    "name,data",
    [
        ("fake.pdf", b"just some text"),
        ("fake.docx", b"%PDF-1.4 ..."),
        ("fake.png", b"GIF89a...."),
        ("binary.txt", b"\x00\x01\x02\x03binary\x00\x00"),
        ("zip.csv", b"PK\x03\x04 not a csv"),
    ],
)
def test_content_must_match_extension(tmp_path, name, data):
    path = tmp_path / name
    path.write_bytes(data)
    with pytest.raises(ConversionError) as err:
        check_content(path, Path(name).suffix)
    assert err.value.status == 415


def test_empty_file_is_rejected(tmp_path):
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, "empty.txt", b"")
    assert err.value.status == 422


@pytest.mark.parametrize(
    "name,tool",
    [
        ("msword_example.docx", "LibreOffice"),
        ("openoffice_example.odt", "LibreOffice"),
        ("rtf_example.rtf", "LibreOffice"),
        ("excel_multi_sheet.xlsx", "LibreOffice"),
        ("openoffice_single_sheet.ods", "LibreOffice"),
        ("image_file_1.jpg", "OCR"),
        ("image_file_3.png", "OCR"),
    ],
)
def test_missing_converter_is_503(tmp_path, name, tool):
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, name, (EXAMPLES / name).read_bytes())
    assert err.value.status == 503
    assert tool in err.value.message


def test_postscript_without_ghostscript_is_503(tmp_path):
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, "fig.eps", b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\nshowpage\n")
    assert err.value.status == 503 and "Ghostscript" in err.value.message


# ---- image resolution -------------------------------------------------------------------------------


def _png(dpi: float | None) -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))

    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 0, 0, 0, 0))
    if dpi:
        ppm = round(dpi / 0.0254)
        data += chunk(b"pHYs", struct.pack(">IIB", ppm, ppm, 1))
    return data + chunk(b"IDAT", zlib.compress(b"\x00\x00")) + chunk(b"IEND", b"")


def _jpeg_jfif(dpi: int) -> bytes:
    app0 = b"JFIF\x00\x01\x02" + struct.pack(">BHHBB", 1, dpi, dpi, 0, 0)
    return b"\xff\xd8\xff\xe0" + struct.pack(">H", len(app0) + 2) + app0 + b"\xff\xd9"


def _tiff(dpi: int) -> bytes:
    # Little-endian TIFF with one IFD: XResolution (282, RATIONAL) and ResolutionUnit (296) = inch.
    ifd_offset = 8
    entries = 2
    rational_offset = ifd_offset + 2 + 12 * entries + 4
    ifd = struct.pack("<H", entries)
    ifd += struct.pack("<HHII", 282, 5, 1, rational_offset)
    ifd += struct.pack("<HHIHH", 296, 3, 1, 2, 0)
    ifd += struct.pack("<I", 0)
    return b"II*\x00" + struct.pack("<I", ifd_offset) + ifd + struct.pack("<II", dpi, 1)


def test_image_dpi_readers(tmp_path):
    cases = {
        "a.png": (_png(300), 300),
        "b.png": (_png(None), None),
        "c.jpg": (_jpeg_jfif(72), 72),
        "d.tif": (_tiff(200), 200),
    }
    for name, (data, expected) in cases.items():
        path = tmp_path / name
        path.write_bytes(data)
        got = image_dpi(path)
        assert (got is None) if expected is None else round(got) == expected, name
