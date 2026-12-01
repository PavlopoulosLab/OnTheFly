"""Spreadsheets (.xlsx, .xlsm, .xls, .ods) read with python-calamine and rendered as tables (no LibreOffice).

Every visible, non-empty worksheet becomes a table starting on a new PDF page under the heading
"Sheet: <name>", with a PDF bookmark. The page range of each sheet is returned as a DocumentSection
(frontend/src/types.ts): 0-based, inclusive, exactly matching the PDF's pages.

calamine loads a whole sheet into a dense array, so a tiny crafted file (one cell in A1 and one in
XFD1048576) can ask for gigabytes. This module is therefore run in a separate, memory-limited process
with a timeout (see worker.py); it must not be called inside the server process.
"""

from __future__ import annotations

import datetime as dt
import re
from pathlib import Path

from python_calamine import CalamineWorkbook, SheetTypeEnum, SheetVisibleEnum

from .render import MAX_RENDER_PAGES, MAX_TABLE_COLUMNS, add_table, cap_table, max_table_rows, new_pdf, pages_left

SHEET_EXTENSIONS = (".xls", ".xlsx", ".xlsm", ".ods")

MAX_SHEETS = 50
MAX_WORKBOOK_CELLS = 250_000

_CONTROLS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


class SpreadsheetError(Exception):
    """The workbook cannot be read (HTTP 422)."""


def format_cell(value) -> str:
    """A cell as text: integral numbers without '.0', dates in ISO 8601, booleans as TRUE/FALSE."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float):
        if value.is_integer() and abs(value) < 1e15:
            return str(int(value))
        return format(value, ".15g")  # what Excel shows: 15 significant digits
    if isinstance(value, int):
        return str(value)
    if isinstance(value, dt.datetime):
        return value.isoformat(sep=" ", timespec="seconds" if not value.microsecond else "auto")
    if isinstance(value, dt.date):
        return value.isoformat()
    if isinstance(value, dt.time):
        return value.isoformat(timespec="seconds" if not value.microsecond else "auto")
    if isinstance(value, dt.timedelta):
        seconds = round(value.total_seconds())
        sign = "-" if seconds < 0 else ""
        hours, rest = divmod(abs(seconds), 3600)
        return f"{sign}{hours}:{rest // 60:02d}:{rest % 60:02d}"
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    return _CONTROLS.sub("", text).strip()


def _trim(rows: list[list[str]]) -> list[list[str]]:
    """Drop trailing empty rows and trailing empty columns."""
    while rows and not any(rows[-1]):
        rows.pop()
    width = 0
    for row in rows:
        for c in range(len(row) - 1, width - 1, -1):
            if row[c]:
                width = c + 1
                break
    return [row[:width] for row in rows]


def _quoted(names: list[str]) -> str:
    return ", ".join(f'"{n}"' for n in names)


def render_workbook_pdf(src: Path, out: Path) -> tuple[list[str], list[dict]]:
    """Render a workbook to `out`. Returns (warnings, sections)."""
    try:
        workbook = CalamineWorkbook.from_path(str(src))
        sheets = list(workbook.sheets_metadata)
    except Exception as exc:  # CalamineError, PasswordError, ZipError, XmlError, ...
        name = exc.__class__.__name__
        if "Password" in name or "password" in str(exc).lower() or "encrypt" in str(exc).lower():
            raise SpreadsheetError("This spreadsheet is password-protected. Remove the password and upload it again.") from None
        raise SpreadsheetError("The spreadsheet could not be read. It may be damaged or in an unsupported format.") from None

    warnings: list[str] = []
    hidden: list[str] = []
    empty: list[str] = []
    other: list[str] = []
    unread: list[str] = []
    too_many: list[str] = []
    sections: list[dict] = []
    cells_left = MAX_WORKBOOK_CELLS
    pdf = new_pdf()

    for meta in sheets:
        name = str(meta.name)
        if meta.typ != SheetTypeEnum.WorkSheet:
            other.append(name)
            continue
        if meta.visible != SheetVisibleEnum.Visible:
            hidden.append(name)
            continue
        if len(sections) >= MAX_SHEETS or cells_left <= 0 or pages_left(pdf) <= 0:
            too_many.append(name)
            continue
        try:
            sheet = workbook.get_sheet_by_name(name)
            width = max(1, min(sheet.width, MAX_TABLE_COLUMNS))
            # Read only what can be shown: the cell cap of one table and what is left of the workbook's.
            table_cap = max_table_rows(width)
            wanted = min(table_cap, max(2, cells_left // width))
            raw = sheet.to_python(skip_empty_area=True, nrows=wanted)
        except Exception:
            unread.append(name)
            continue
        rows = _trim([[format_cell(v) for v in row[:MAX_TABLE_COLUMNS]] for row in raw])
        if not rows:
            empty.append(name)
            continue

        label = f'Sheet "{name}"'
        if sheet.width > MAX_TABLE_COLUMNS:
            warnings.append(
                f"{label} has {sheet.width:,} columns; only the first {MAX_TABLE_COLUMNS} are shown and annotated."
            )
        if sheet.height > len(raw):
            why = "" if wanted == table_cap else " (the workbook as a whole is too large to show in full)"
            warnings.append(
                f"{label} is very large; only the first {len(rows) - 1:,} of {sheet.height - 1:,} data rows are "
                f"shown and annotated{why}."
            )
        rows = cap_table(rows, warnings, label)  # already within the caps: this only makes the rows rectangular
        first = pdf.page  # 0-based index of the page add_table starts
        add_table(pdf, rows, warnings, title=f"Sheet: {name}", outline=name, label=label)
        sections.append({"name": name, "firstPage": first, "lastPage": pdf.page - 1})
        cells_left -= len(rows) * len(rows[0])

    if hidden:
        warnings.append(f"Hidden sheets were left out: {_quoted(hidden)}.")
    if empty:
        warnings.append(f"Empty sheets were left out: {_quoted(empty)}.")
    if other:
        warnings.append(f"Chart and macro sheets (no cells) were left out: {_quoted(other)}.")
    if unread:
        warnings.append(f"These sheets could not be read and were left out: {_quoted(unread)}.")
    if too_many:
        reason = (
            f"at most {MAX_SHEETS} sheets, {MAX_WORKBOOK_CELLS:,} cells and {MAX_RENDER_PAGES:,} pages are shown"
        )
        warnings.append(f"The workbook is very large ({reason}); these sheets were left out: {_quoted(too_many)}.")
    if not sections:
        if unread and not (hidden or empty or other or too_many):
            raise SpreadsheetError("The spreadsheet could not be read. It may be damaged or in an unsupported format.")
        raise SpreadsheetError("The spreadsheet has no visible sheet with data.")

    if len(sections) > 1:
        pdf.page_mode = "USE_OUTLINES"
    pdf.output(str(out))
    return warnings, sections
