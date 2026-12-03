"""Conversion of text formats to PDF, PDF checks, sniffing, encodings and missing converters."""

from __future__ import annotations

import io
import re
import struct
import time
import zlib
from pathlib import Path

import pytest
from pypdf import PdfReader, PdfWriter

from onthefly import convert as convert_module
from onthefly import render
from onthefly.config import Converters
from onthefly.convert import (
    ConversionError,
    check_content,
    convert,
    decode_text,
    image_dpi,
    inspect_pdf,
    pretty_xml,
)

from .conftest import EXAMPLES, NO_CONVERTERS
from .workbooks import compressed_text_pdf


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
        ("wp707_dna_damage_response.png", "OCR"),
        ("wp45_g1_to_s_cell_cycle_control.png", "OCR"),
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


# ---- resource limits (review fixes) -----------------------------------------------------------------


def test_form_feed_runs_are_collapsed(tmp_path):
    result = run_convert(tmp_path, "ff.txt", b"\f\fpage one TP53\f\f \n\f\fpage two BRCA1\f\f\f")
    pages = PdfReader(str(result.pdf_path)).pages
    assert len(pages) == 2
    assert "TP53" in pages[0].extract_text() and "BRCA1" in pages[1].extract_text()


def test_many_form_feeds_do_not_explode(tmp_path):
    result = run_convert(tmp_path, "ff.txt", b"TP53" + b"\f" * 500_000 + b"BRCA1")
    assert len(PdfReader(str(result.pdf_path)).pages) == 2


def test_text_page_cap(tmp_path, monkeypatch):
    monkeypatch.setattr(render, "MAX_RENDER_PAGES", 3)
    result = run_convert(tmp_path, "many.txt", "\f".join(f"page {i} TP53" for i in range(10)).encode())
    assert len(PdfReader(str(result.pdf_path)).pages) == 3
    assert result.warnings == ["The document is very long; only the first 3 pages are shown and annotated."]
    # Newlines alone cannot get around the cap either.
    result = run_convert(tmp_path, "lines.txt", b"TP53" + b"\n" * 100_000 + b"BRCA1")
    assert len(PdfReader(str(result.pdf_path)).pages) <= 4
    assert result.warnings == ["The document is very long; only the first 3 pages are shown and annotated."]


def test_table_page_cap(tmp_path, monkeypatch):
    monkeypatch.setattr(render, "MAX_RENDER_PAGES", 4)
    rows = "\n".join(f'gene{i},"{"long text " * 60}"' for i in range(3000))
    result = run_convert(tmp_path, "big.csv", ("name,description\n" + rows).encode())
    assert len(PdfReader(str(result.pdf_path)).pages) <= 5
    assert len(result.warnings) == 1 and "too long to show in full" in result.warnings[0]


def test_csv_columns_are_capped(tmp_path):
    header = ",".join(f"col{i}" for i in range(300))
    row = ",".join(f"g{i}" for i in range(300))
    result = run_convert(tmp_path, "wide.csv", f"{header}\n{row}\n{row}\n".encode())
    assert result.warnings == ["The table has 300 columns; only the first 200 are shown and annotated."]
    found = words(pdf_text(result.pdf_path))
    assert {"col0", "col199", "g199"} <= found and "col200" not in found


def test_huge_column_count_cannot_bypass_the_cell_cap():
    rows = [[f"c{i}" for i in range(100_000)] for _ in range(3)]
    warnings: list[str] = []
    capped = render.cap_table(rows, warnings)
    assert len(capped[0]) == render.MAX_TABLE_COLUMNS
    assert sum(len(r) for r in capped) <= render.MAX_TABLE_CELLS


def test_large_xml_is_not_pretty_printed(tmp_path, monkeypatch):
    monkeypatch.setattr(render, "MAX_PRETTY_XML_CHARS", 100)
    xml = "<genes>" + "".join(f"<g>TP53 {i}</g>" for i in range(50)) + "</genes>"
    result = run_convert(tmp_path, "big.xml", xml.encode())
    assert result.warnings == ["The XML file is large, so it is shown as it is, without re-indenting."]
    assert "TP53" in pdf_text(result.pdf_path)


def test_html_saved_as_doc_is_refused(tmp_path):
    for data in (b"<html><img src='http://example.org/x.png'>TP53</html>", "<html>TP53</html>".encode("utf-16"),
                 b"MIME-Version: 1.0\r\nContent-Type: multipart/related"):  # fmt: skip
        with pytest.raises(ConversionError) as err:
            run_convert(tmp_path, "page.doc", data)
        assert err.value.status == 415 and "web page" in err.value.message


def test_converter_output_is_not_shown_to_users(tmp_path, caplog):
    fake = tmp_path / "fake-soffice"
    fake.write_text("#!/bin/sh\necho 'Error: /srv/secret/path/original.docx is broken' >&2\nexit 1\n")
    fake.chmod(0o755)
    converters = Converters(soffice=str(fake), gs=None, rapidocr=False)
    doc = tmp_path / "doc"
    doc.mkdir()
    src = doc / "original.docx"
    src.write_bytes((EXAMPLES / "msword_example.docx").read_bytes())
    with pytest.raises(ConversionError) as err:
        convert(src, ".docx", doc, converters, 30)
    assert err.value.status == 422
    assert "/srv/secret" not in err.value.message and "LibreOffice could not convert" in err.value.message
    assert "/srv/secret" in caplog.text  # logged for the operator


def test_pdf_decompression_bomb_is_bounded(tmp_path):
    bomb = tmp_path / "bomb.pdf"
    bomb.write_bytes(compressed_text_pdf(200_000_000))  # 200 MB of text operators in a ~0.5 MB file
    started = time.monotonic()
    check = inspect_pdf(bomb)
    assert time.monotonic() - started < 10
    assert check.pages == 1  # the stream is over pypdf's (lowered) limits: not extracted, not fatal


def test_pdf_page_cap(tmp_path, monkeypatch):
    monkeypatch.setattr(convert_module, "MAX_PDF_PAGES", 2)
    writer = PdfWriter()
    for _ in range(3):
        writer.add_blank_page(200, 200)
    path = tmp_path / "three.pdf"
    with path.open("wb") as fh:
        writer.write(fh)
    with pytest.raises(ConversionError) as err:
        inspect_pdf(path)
    assert err.value.status == 422 and "at most 2 pages" in err.value.message


def test_pdf_check_runs_in_a_separate_process(tmp_path):
    data = (EXAMPLES / "pdf_file_2.pdf").read_bytes()
    (tmp_path / "document.pdf").write_bytes(data)
    check = convert_module.check_pdf(tmp_path / "document.pdf", tmp_path, 30)
    assert check.pages > 1 and check.has_text


def test_worker_failures_are_generic(tmp_path):
    with pytest.raises(ConversionError) as err:
        convert_module.run_worker("no-such-task", [], tmp_path, 30, "Testing")
    assert err.value.status == 422


def test_slow_converter_is_stopped(tmp_path):
    started = time.monotonic()
    with pytest.raises(ConversionError) as err:
        convert_module._run(["sleep", "30"], tmp_path, 1, "The test tool")
    assert time.monotonic() - started < 10
    assert err.value.message == "The test tool took longer than 1 seconds and was stopped."


def test_converted_pdf_size_cap(tmp_path):
    src = tmp_path / "original.txt"
    src.write_bytes(b"TP53 " * 1000)
    with pytest.raises(ConversionError) as err:
        convert(src, ".txt", tmp_path, NO_CONVERTERS, 30, max_pdf_bytes=1000)
    assert err.value.status == 422 and "too large" in err.value.message


def test_password_protected_office_file_is_explained(tmp_path):
    path = tmp_path / "secret.docx"
    path.write_bytes(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 600)
    with pytest.raises(ConversionError) as err:
        check_content(path, ".docx")
    assert err.value.status == 415 and "password" in err.value.message


def test_zip_that_is_not_an_office_document_is_refused(tmp_path):
    import zipfile

    path = tmp_path / "notes.xlsx"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("readme.txt", "hello")
    with pytest.raises(ConversionError) as err:
        check_content(path, ".xlsx")
    assert err.value.status == 422 and "xl/workbook.xml" in err.value.message


def test_mismatch_message_says_what_the_file_looks_like(tmp_path):
    path = tmp_path / "paper.pdf"
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 40)
    with pytest.raises(ConversionError) as err:
        check_content(path, ".pdf")
    assert "a PNG image" in err.value.message
