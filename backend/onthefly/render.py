"""Pure-Python rendering of text, XML and tables to PDF (fpdf2 + bundled DejaVu fonts).

Everything here is bounded: text is cut at MAX_TEXT_CHARS, tables at MAX_TABLE_COLUMNS columns and
MAX_TABLE_CELLS cells, and no document grows beyond MAX_RENDER_PAGES pages. Whatever is cut is reported
in a warning that the web app shows next to the document.
"""

from __future__ import annotations

import csv
import io
import math
import re
from dataclasses import dataclass
from pathlib import Path
from xml.dom import minidom
from xml.parsers.expat import ExpatError

from fpdf import FPDF
from fpdf.fonts import FontFace

from .config import FONTS_DIR

# fpdf2 does about 300 text pages per second.
MAX_TEXT_CHARS = 3_000_000
MAX_RENDER_PAGES = 2_000
MAX_TABLE_CELLS = 60_000
MAX_TABLE_COLUMNS = 200
MAX_TABLE_COLUMNS_PER_BAND = 14
MAX_CELL_LINES = 12
# minidom builds a full DOM; larger XML files are shown as they are.
MAX_PRETTY_XML_CHARS = 1_500_000
# Lines handed to fpdf2 per call, so the page cap is checked often enough.
_LINES_PER_BATCH = 200

SANS = "DejaVuSans"
MONO = "DejaVuSansMono"
_MARGIN = 15  # mm
_PT = 0.3528  # mm per point
_CELL_PADDING = 0.8  # mm

PAGES_WARNING = "The document is very long; only the first {:,} pages are shown and annotated."


def new_pdf() -> FPDF:
    pdf = FPDF(unit="mm", format="A4")
    pdf.add_font(SANS, "", str(FONTS_DIR / "DejaVuSans.ttf"))
    pdf.add_font(SANS, "B", str(FONTS_DIR / "DejaVuSans-Bold.ttf"))
    pdf.add_font(MONO, "", str(FONTS_DIR / "DejaVuSansMono.ttf"))
    pdf.set_margins(_MARGIN, _MARGIN, _MARGIN)
    pdf.set_auto_page_break(True, margin=_MARGIN)
    pdf.set_creator("OnTheFly 3.0")
    return pdf


def _warn_once(warnings: list[str], message: str) -> None:
    if message not in warnings:
        warnings.append(message)


def pages_left(pdf: FPDF) -> int:
    return MAX_RENDER_PAGES - pdf.page


# ---------------------------------------------------------------------------------------------------
# Plain text
# ---------------------------------------------------------------------------------------------------


def cap_text(text: str, warnings: list[str]) -> str:
    if len(text) > MAX_TEXT_CHARS:
        warnings.append(
            f"The text is very long; only the first {MAX_TEXT_CHARS:,} characters are shown and annotated."
        )
        cut = text.rfind("\n", 0, MAX_TEXT_CHARS)
        text = text[: cut if cut > MAX_TEXT_CHARS // 2 else MAX_TEXT_CHARS]
    return text


def collapse_form_feeds(text: str) -> str:
    """One page break per run of form feeds (blank pages in between are dropped), none at the ends."""
    text = re.sub(r"\f[\s\f]*\f", "\f", text)
    text = re.sub(r"^[\s\f]*\f", "", text)
    return re.sub(r"\f[\s\f]*$", "", text)


def is_preformatted(text: str) -> bool:
    """Whether a plain text depends on character alignment (columns, tabs, ASCII art) -> monospace."""
    lines = [ln for ln in text.split("\n")[:2000] if ln.strip()]
    if not lines:
        return False
    aligned = sum(1 for ln in lines if "\t" in ln or re.search(r"\S {3,}\S", ln) or ln.startswith("    "))
    return aligned / len(lines) >= 0.2


def write_text(pdf: FPDF, text: str, mono: bool, warnings: list[str]) -> None:
    """Write text with wrapping, each form feed starting a new page, stopping at MAX_RENDER_PAGES."""
    font, size = (MONO, 9.5) if mono else (SANS, 10.5)
    line_height = size * _PT * 1.35
    for segment in collapse_form_feeds(text).split("\f"):
        if pages_left(pdf) <= 0:
            _warn_once(warnings, PAGES_WARNING.format(MAX_RENDER_PAGES))
            return
        pdf.add_page()
        pdf.set_font(font, size=size)
        if mono:
            segment = segment.expandtabs(8)
        lines = segment.split("\n")
        for start in range(0, len(lines), _LINES_PER_BATCH):
            if start and pages_left(pdf) <= 0:
                _warn_once(warnings, PAGES_WARNING.format(MAX_RENDER_PAGES))
                return
            batch = "\n".join(lines[start : start + _LINES_PER_BATCH])
            if batch:
                # align="L": justified text would stretch word spacing in pdf.js's text layer.
                pdf.multi_cell(0, line_height, batch, align="L", new_x="LMARGIN", new_y="NEXT")
            else:
                pdf.ln(line_height)


def render_text_pdf(text: str, out: Path, mono: bool | None = None) -> list[str]:
    """Render plain text to a PDF. Monospace when the layout depends on alignment."""
    warnings: list[str] = []
    text = cap_text(text, warnings)
    pdf = new_pdf()
    write_text(pdf, text, is_preformatted(text) if mono is None else mono, warnings)
    if pdf.page == 0:
        pdf.add_page()
    pdf.output(str(out))
    return warnings


# ---------------------------------------------------------------------------------------------------
# XML
# ---------------------------------------------------------------------------------------------------


def pretty_xml(text: str) -> tuple[str, bool]:
    """Pretty-print XML (2-space indent, prefixes and comments kept). Returns (text, well_formed)."""
    try:
        dom = minidom.parseString(text.encode("utf-8"))
    except (ExpatError, ValueError):
        return text, False

    def strip_blank(node) -> None:
        for child in list(node.childNodes):
            if child.nodeType == child.TEXT_NODE and not child.data.strip():
                node.removeChild(child)
            elif child.hasChildNodes():
                strip_blank(child)

    strip_blank(dom)
    pretty = dom.toprettyxml(indent="  ")
    declaration = re.match(r"\s*(<\?xml[^>]*\?>)", text)
    lines = pretty.split("\n")
    if lines and lines[0].startswith("<?xml"):
        lines[0] = declaration.group(1) if declaration else ""
    return "\n".join(ln for ln in lines if ln.strip()), True


def render_xml_pdf(text: str, out: Path) -> list[str]:
    if len(text) > MAX_PRETTY_XML_CHARS:
        warnings = ["The XML file is large, so it is shown as it is, without re-indenting."]
        return warnings + render_text_pdf(text, out, mono=True)
    pretty, ok = pretty_xml(text)
    warnings = [] if ok else ["The XML is not well-formed; it is shown as plain text."]
    warnings += render_text_pdf(pretty, out, mono=True)
    return warnings


# ---------------------------------------------------------------------------------------------------
# Tables (CSV/TSV and spreadsheet sheets)
# ---------------------------------------------------------------------------------------------------


def _sniff_delimiter(text: str, ext: str) -> str:
    if ext == ".tsv":
        return "\t"
    sample = text[:20000]
    try:
        return csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
    except csv.Error:
        return ","


def parse_table(text: str, ext: str) -> list[list[str]]:
    csv.field_size_limit(16 * 1024 * 1024)
    reader = csv.reader(io.StringIO(text), delimiter=_sniff_delimiter(text, ext))
    rows = [[cell.strip() for cell in row] for row in reader]
    while rows and not any(rows[-1]):
        rows.pop()
    return rows


def max_table_rows(ncols: int) -> int:
    """Rows (header included) kept for a table of `ncols` columns (ncols <= MAX_TABLE_COLUMNS)."""
    return max(2, MAX_TABLE_CELLS // max(1, ncols))


def cap_table(rows: list[list[str]], warnings: list[str], label: str = "The table", total_rows: int | None = None) -> list[list[str]]:
    """Cut a table to MAX_TABLE_COLUMNS columns and MAX_TABLE_CELLS cells; returns rectangular rows.

    `total_rows` is the real number of rows when `rows` was already read only partially.
    """
    if not rows:
        return rows
    ncols = max(len(r) for r in rows)
    if ncols > MAX_TABLE_COLUMNS:
        warnings.append(
            f"{label} has {ncols:,} columns; only the first {MAX_TABLE_COLUMNS} are shown and annotated."
        )
        ncols = MAX_TABLE_COLUMNS
        rows = [r[:ncols] for r in rows]
    total = max(total_rows or 0, len(rows))
    keep = max_table_rows(ncols)
    if total > keep:
        warnings.append(
            f"{label} is very large; only the first {keep - 1:,} of {total - 1:,} data rows are shown and annotated."
        )
        rows = rows[:keep]
    return [r + [""] * (ncols - len(r)) for r in rows]


def _font_size_for(columns: int) -> float:
    return 9 if columns <= 6 else 8 if columns <= 10 else 7


@dataclass
class _Band:
    start: int
    end: int
    landscape: bool
    size: float
    widths: list[float]
    limits: list[int]  # characters kept per cell
    per_line: list[int]  # characters per wrapped line, per column
    line_height: float


def _plan_band(pdf: FPDF, rows: list[list[str]], start: int, end: int) -> _Band:
    band_cols = end - start
    landscape = band_cols > 5
    size = _font_size_for(band_cols)
    usable = (297 if landscape else 210) - 2 * _MARGIN
    # Column widths follow the typical (90th percentile, capped) content width, and are never
    # narrower than the longest word of the header, so short columns stay narrow and headers unbroken.
    desired = []
    for c in range(start, end):
        pdf.set_font(SANS, size=size)
        widths_mm = sorted(pdf.get_string_width(r[c][:80]) for r in rows[1:300]) or [0.0]
        typical = min(widths_mm[int(len(widths_mm) * 0.9)], usable / 3)
        pdf.set_font(SANS, "B", size=size)
        header = max((pdf.get_string_width(w) for w in rows[0][c].split()), default=0.0)
        desired.append(max(typical, header, 6.0) + 2.5)
    pdf.set_font(SANS, size=size)
    scale = usable / sum(desired)
    widths = [w * scale for w in desired]
    # Keep every row shorter than a page: limit each cell to MAX_CELL_LINES wrapped lines.
    char_mm = size * _PT * 0.55
    per_line = [max(1, int((w - 2 * _CELL_PADDING) / char_mm)) for w in widths]
    limits = [max(8, int(w / char_mm) * MAX_CELL_LINES) for w in widths]
    return _Band(start, end, landscape, size, widths, limits, per_line, size * _PT * 1.3)


def _clip_cell(cell: str, limit: int) -> str:
    if cell.count("\n") >= MAX_CELL_LINES:
        cell = "\n".join(cell.split("\n")[:MAX_CELL_LINES]) + "…"
    return cell if len(cell) <= limit else cell[: limit - 1] + "…"


def _row_fraction(row: list[str], band: _Band) -> float:
    """Estimated fraction of a page that one row of a band takes."""
    lines = 1
    for c, per_line in zip(range(band.start, band.end), band.per_line):
        cell = row[c]
        if cell:
            est = sum(max(1, math.ceil(len(part) / per_line)) for part in cell.split("\n"))
            lines = max(lines, min(est, MAX_CELL_LINES + 1))
    page_height = (210 if band.landscape else 297) - 2 * _MARGIN
    return (lines * band.line_height + 2 * _CELL_PADDING) / page_height


def add_table(
    pdf: FPDF,
    rows: list[list[str]],
    warnings: list[str],
    *,
    title: str | None = None,
    outline: str | None = None,
    label: str = "The table",
) -> None:
    """Add a table (rectangular rows, first row = header) starting on a new page.

    The header row is repeated on every page; wide tables are split into bands of
    MAX_TABLE_COLUMNS_PER_BAND columns, each band starting on a new page (landscape when wide).
    `title` is printed above the table, `outline` adds a PDF bookmark on its first page. Rows that would
    take the document past MAX_RENDER_PAGES are left out with a warning.
    """
    ncols = len(rows[0])
    bands = [
        _plan_band(pdf, rows, s, min(s + MAX_TABLE_COLUMNS_PER_BAND, ncols))
        for s in range(0, ncols, MAX_TABLE_COLUMNS_PER_BAND)
    ]

    # Page budget (estimated; 15% kept for repeated headers and titles).
    budget = max(1.0, pages_left(pdf) * 0.85 - len(bands))
    used = sum(_row_fraction(rows[0], b) for b in bands)
    keep = 1
    for row in rows[1:]:
        used += sum(_row_fraction(row, b) for b in bands)
        if used > budget:
            break
        keep += 1
    if keep < len(rows):
        warnings.append(
            f"{label} is too long to show in full; only the first {keep - 1:,} of {len(rows) - 1:,} data rows "
            "are shown and annotated."
        )
        rows = rows[:keep]

    for index, band in enumerate(bands):
        pdf.add_page(orientation="L" if band.landscape else "P")
        if index == 0 and outline:
            pdf.start_section(outline)
        heading = title
        if len(bands) > 1:
            columns = f"columns {band.start + 1}-{band.end} of {ncols}"
            heading = f"{title} ({columns})" if title else columns[0].upper() + columns[1:]
        if heading:
            heading_size = 11 if title else band.size
            pdf.set_font(SANS, "B", size=heading_size)
            pdf.multi_cell(0, heading_size * _PT * 1.4, heading, align="L", new_x="LMARGIN", new_y="NEXT")
            pdf.ln(1.5)
        pdf.set_font(SANS, size=band.size)
        with pdf.table(
            col_widths=tuple(band.widths),
            width=pdf.epw,
            first_row_as_headings=True,
            line_height=band.line_height,
            text_align="LEFT",
            headings_style=FontFace(emphasis="BOLD", fill_color=(235, 235, 235)),
            borders_layout="HORIZONTAL_LINES",
            padding=_CELL_PADDING,
        ) as table:
            for r in rows:
                row = table.row()
                for c, limit in zip(range(band.start, band.end), band.limits):
                    row.cell(_clip_cell(r[c], limit))


def render_table_pdf(text: str, ext: str, out: Path) -> list[str]:
    """Render CSV/TSV as a readable table: wrapped cells, header row repeated on every page,
    landscape for wide tables, very wide tables split into bands of columns."""
    warnings: list[str] = []
    rows = parse_table(text, ext)
    if not rows:
        return render_text_pdf(text, out)
    if max(len(r) for r in rows) == 1:
        # Not really a table: show the lines as text.
        return render_text_pdf("\n".join(r[0] if r else "" for r in rows), out)
    rows = cap_table(rows, warnings)
    pdf = new_pdf()
    add_table(pdf, rows, warnings)
    pdf.output(str(out))
    return warnings
