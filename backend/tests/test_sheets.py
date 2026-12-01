"""Spreadsheets without LibreOffice: python-calamine + fpdf2, one table per sheet, sections = page ranges."""

from __future__ import annotations

import datetime as dt
import time
from pathlib import Path

import pytest
from pypdf import PdfReader

from onthefly import render
from onthefly.convert import ConversionError, convert
from onthefly.sheets import format_cell, render_workbook_pdf

from .conftest import EXAMPLES, NO_CONVERTERS
from .workbooks import date, datetime_, error, make_xlsx


def run_convert(tmp_path: Path, ext: str, data: bytes, timeout: int = 60):
    src = tmp_path / f"original{ext}"
    src.write_bytes(data)
    return convert(src, ext, tmp_path, NO_CONVERTERS, timeout)


def section_text(reader: PdfReader, section: dict) -> str:
    return "\n".join(reader.pages[i].extract_text() for i in range(section["firstPage"], section["lastPage"] + 1))


def assert_sections_tile_the_pdf(sections: list[dict], reader: PdfReader) -> None:
    """Sections are contiguous, in order, start at page 0 and end at the last page."""
    assert sections[0]["firstPage"] == 0
    for previous, current in zip(sections, sections[1:]):
        assert current["firstPage"] == previous["lastPage"] + 1
    for s in sections:
        assert s["firstPage"] <= s["lastPage"]
    assert sections[-1]["lastPage"] == len(reader.pages) - 1


def test_multi_sheet_example(tmp_path):
    result = run_convert(tmp_path, ".xlsx", (EXAMPLES / "excel_multi_sheet.xlsx").read_bytes())
    assert result.source_format == "table"
    assert result.warnings == []
    names = [s["name"] for s in result.sections]
    assert names == ["1-gse48060-Normalized", "2-GSE60993-Normalized", "3-gse61144-Normalized", "4-gse66360-Normalized"]
    reader = PdfReader(str(result.pdf_path))
    assert_sections_tile_the_pdf(result.sections, reader)

    texts = [section_text(reader, s) for s in result.sections]
    # Every sheet starts on its own page with its heading.
    for s in result.sections:
        assert reader.pages[s["firstPage"]].extract_text().startswith(f"Sheet: {s['name']}")
    # Genes from each sheet, and only on that sheet's pages.
    assert "abca13" in texts[0] and "abcb1" in texts[0]
    assert "galnac4s_6st" in texts[1] and "galnac4s_6st" not in texts[0] + texts[2] + texts[3]
    assert "treml3" in texts[2] and "treml3" not in texts[0] + texts[1] + texts[3]
    assert "abca13" in texts[3]
    # Integral numbers lose their ".0"; text that looks like a number stays as it is.
    assert "334281" in texts[0] and "334281.0" not in texts[0] and "383.98" in texts[0]
    # One PDF bookmark per sheet, on its first page.
    outline = [(item.title, reader.get_destination_page_number(item)) for item in reader.outline]
    assert outline == [(s["name"], s["firstPage"]) for s in result.sections]


def test_single_sheet_ods_example(tmp_path):
    result = run_convert(tmp_path, ".ods", (EXAMPLES / "openoffice_single_sheet.ods").read_bytes())
    assert result.source_format == "table"
    assert [s["name"] for s in result.sections] == ["Φύλλο1"]
    reader = PdfReader(str(result.pdf_path))
    assert_sections_tile_the_pdf(result.sections, reader)
    text = section_text(reader, result.sections[0])
    assert text.startswith("Sheet: Φύλλο1")
    assert {"IL32", "ENSG00000008517", "protein_coding", "3065297"} <= set(text.split())


def test_hidden_and_empty_sheets_are_left_out(tmp_path):
    data = make_xlsx(
        [
            ("Genes", None, {(0, 0): "gene", (0, 1): "score", (1, 0): "TP53", (1, 1): 2.0, (2, 0): "BRCA1", (2, 1): 0.5}),
            ("Secret", "hidden", {(0, 0): "MDM2"}),
            ("Empty", None, {}),
            ("Internal", "veryHidden", {(0, 0): "KRAS"}),
            ("More genes", None, {(3, 2): "EGFR"}),  # data not at A1
        ]
    )
    result = run_convert(tmp_path, ".xlsx", data)
    assert [s["name"] for s in result.sections] == ["Genes", "More genes"]
    assert result.warnings == [
        'Hidden sheets were left out: "Secret", "Internal".',
        'Empty sheets were left out: "Empty".',
    ]
    reader = PdfReader(str(result.pdf_path))
    assert_sections_tile_the_pdf(result.sections, reader)
    everything = "\n".join(p.extract_text() for p in reader.pages)
    assert "TP53" in everything and "EGFR" in everything
    assert "MDM2" not in everything and "KRAS" not in everything


def test_cell_formatting_in_rendered_sheet(tmp_path):
    data = make_xlsx(
        [
            (
                "Data",
                None,
                {
                    (0, 0): "gene", (0, 1): "value", (0, 2): "flag", (0, 3): "when",
                    (1, 0): "TP53", (1, 1): 2.0, (1, 2): True, (1, 3): date(45000),
                    (2, 0): "BRCA1", (2, 1): 0.1, (2, 2): False, (2, 3): datetime_(45000.5),
                    (3, 0): "EGFR", (3, 1): error("#DIV/0!"), (3, 2): 3, (3, 3): 1e20,
                },
            )
        ]
    )  # fmt: skip
    result = run_convert(tmp_path, ".xlsx", data)
    text = PdfReader(str(result.pdf_path)).pages[0].extract_text()
    assert "TP53 2 TRUE 2023-03-15" in text
    assert "BRCA1 0.1 FALSE 2023-03-15 12:00:00" in text
    assert "EGFR" in text and "1e+20" in text and "3.0" not in text


@pytest.mark.parametrize(
    "value,expected",
    [
        (None, ""),
        (2.0, "2"),
        (-7.0, "-7"),
        (0.1 + 0.2, "0.3"),
        (1e20, "1e+20"),
        (12, "12"),
        (True, "TRUE"),
        (False, "FALSE"),
        (dt.date(2024, 2, 29), "2024-02-29"),
        (dt.datetime(2024, 2, 29, 13, 5, 9), "2024-02-29 13:05:09"),
        (dt.time(8, 30), "08:30:00"),
        (dt.timedelta(hours=26, minutes=3), "26:03:00"),
        ("  TP53\r\nMDM2 \x07", "TP53\nMDM2"),
    ],
)
def test_format_cell(value, expected):
    assert format_cell(value) == expected


def test_wide_and_long_sheet_is_capped_with_warnings(tmp_path, monkeypatch):
    monkeypatch.setattr(render, "MAX_TABLE_CELLS", 300)
    cells = {(0, c): f"h{c}" for c in range(250)}
    cells.update({(r, c): f"g{r}x{c}" for r in range(1, 6) for c in range(250)})
    src = tmp_path / "wide.xlsx"
    src.write_bytes(make_xlsx([("Wide", None, cells)]))
    warnings, sections = render_workbook_pdf(src, tmp_path / "out.pdf")
    assert sections[0]["name"] == "Wide"
    assert 'Sheet "Wide" has 250 columns; only the first 200 are shown and annotated.' in warnings
    assert any(w.startswith('Sheet "Wide" is very large; only the first 1 of 5 data rows') for w in warnings)
    text = "\n".join(p.extract_text() for p in PdfReader(str(tmp_path / "out.pdf")).pages)
    assert "g1x199" in text and "g1x200" not in text and "g2x0" not in text


def test_sheet_with_only_a_header_row(tmp_path):
    result = run_convert(tmp_path, ".xlsx", make_xlsx([("Only", None, {(0, 0): "TP53", (0, 1): "BRCA1"})]))
    assert result.sections == [{"name": "Only", "firstPage": 0, "lastPage": 0}]
    assert "TP53" in PdfReader(str(result.pdf_path)).pages[0].extract_text()


def test_workbook_without_visible_data_is_422(tmp_path):
    data = make_xlsx([("Empty", None, {}), ("Hidden", "hidden", {(0, 0): "TP53"})])
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, ".xlsx", data)
    assert err.value.status == 422 and "no visible sheet" in err.value.message


def test_damaged_workbooks(tmp_path):
    # A zip that is not a workbook.
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("hello.txt", "TP53")
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, ".xlsx", buf.getvalue())
    assert err.value.status == 422
    # A truncated zip.
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, ".ods", (EXAMPLES / "openoffice_single_sheet.ods").read_bytes()[:5000])
    assert err.value.status == 422
    # An OLE file that is not an Excel workbook.
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, ".xls", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 600)
    assert err.value.status == 422


def test_html_saved_as_xls_is_refused(tmp_path):
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, ".xls", b"<html><body><table><tr><td>TP53</td></tr></table></body></html>")
    assert err.value.status == 415 and "web page" in err.value.message


def test_zip_bomb_is_refused_before_parsing(tmp_path, monkeypatch):
    from onthefly import convert as convert_module

    monkeypatch.setattr(convert_module, "MAX_UNZIPPED_BYTES", 10_000)
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, ".xlsx", (EXAMPLES / "excel_multi_sheet.xlsx").read_bytes())
    assert err.value.status == 422 and "unpacks" in err.value.message


def test_sparse_sheet_cannot_exhaust_the_server(tmp_path):
    """Two cells at A1 and XFD1048576 make calamine allocate a huge dense range. The worker process is
    memory-limited (Linux) and stopped after the timeout; the server itself is not affected."""
    data = make_xlsx([("Sparse", None, {(0, 0): "a", (1048575, 16383): "b"})])
    started = time.monotonic()
    with pytest.raises(ConversionError) as err:
        run_convert(tmp_path, ".xlsx", data, timeout=3)
    assert err.value.status == 422
    assert time.monotonic() - started < 20
