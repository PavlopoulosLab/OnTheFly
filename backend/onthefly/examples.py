"""The bundled example files (ONTHEFLY_EXAMPLES_DIR, default ../examples): catalog, download and loading.

Only the file names in CATALOG are ever served, so a request cannot reach any other file.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from .config import Converters
from .storage import file_extension


@dataclass(frozen=True)
class Example:
    file: str
    label: str
    group: str  # ExampleFile.group: 'PDF' | 'Office text' | 'Spreadsheet' | 'Text' | 'Image'


# In the order and with the labels shown to users (Help page and Examples menu).
CATALOG: tuple[Example, ...] = (
    Example("pdf_file_1.pdf", "Example PDF 1", "PDF"),
    Example("pdf_file_2.pdf", "Example PDF 2", "PDF"),
    Example("msword_example.docx", "MS Word (*.docx) example", "Office text"),
    Example("openoffice_example.odt", "OpenOffice/LibreOffice (*.odt) example", "Office text"),
    Example("rtf_example.rtf", "Rich Text Format (*.rtf) example", "Office text"),
    Example("openoffice_single_sheet.ods", "LibreOffice (*.ods) example (1 sheet)", "Spreadsheet"),
    Example("excel_multi_sheet.xlsx", "MS Excel (*.xlsx) example (multiple sheets)", "Spreadsheet"),
    Example("example_txt.txt", "Simple text file (*.txt)", "Text"),
    Example("example_tab_delimited.tsv", "Tab delimited text file (*.tsv)", "Text"),
    Example("example_comma_delimited.csv", "Comma delimited text file (*.csv)", "Text"),
    Example("wp707_dna_damage_response.png", "Example image 1: DNA damage response pathway (WikiPathways WP707)", "Image"),
    Example("wp179_cell_cycle.jpg", "Example image 2: Cell cycle pathway (WikiPathways WP179)", "Image"),
    Example("wp45_g1_to_s_cell_cycle_control.png", "Example image 3: G1 to S cell cycle control (WikiPathways WP45)", "Image"),
)
_BY_FILE = {e.file: e for e in CATALOG}

# Group titles as the users named them (for the Help page; the web app has its own copy).
GROUP_TITLES = {
    "PDF": "Example PDF Files",
    "Office text": "Example Office Text (MS Word, OpenOffice, LibreOffice etc) Files",
    "Spreadsheet": "Example spreadsheet (MS Excel, LibreOffice etc) files",
    "Text": "Example text files",
    "Image": "Example image files",
}

MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".odt": "application/vnd.oasis.opendocument.text",
    ".rtf": "application/rtf",
    ".ods": "application/vnd.oasis.opendocument.spreadsheet",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".txt": "text/plain; charset=utf-8",
    ".tsv": "text/tab-separated-values; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".jpg": "image/jpeg",
    ".png": "image/png",
}


def needs(file: str) -> str | None:
    """The optional converter an example needs ('libreoffice', 'ocr', 'ghostscript'), or None."""
    ext = file_extension(file)
    if ext in (".doc", ".docx", ".odt", ".rtf"):
        return "libreoffice"
    if ext in (".bmp", ".png", ".jpg", ".jpeg", ".tif", ".tiff"):
        return "ocr"
    if ext in (".ps", ".eps"):
        return "ghostscript"
    return None  # PDFs with a text layer, spreadsheets (calamine) and text formats work everywhere


def is_available(file: str, converters: Converters) -> bool:
    need = needs(file)
    return need is None or bool(getattr(converters, need))


def example_path(examples_dir: Path, file: str) -> Path | None:
    """Path of a catalogued example that exists, or None. Names outside the catalog are never resolved."""
    if file not in _BY_FILE:
        return None
    root = examples_dir.resolve()
    path = (root / file).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return None
    return path


def list_examples(examples_dir: Path, converters: Converters) -> list[dict]:
    """ExampleFile[] (frontend/src/types.ts) for the catalogued files present in examples_dir."""
    items = []
    for example in CATALOG:
        path = example_path(examples_dir, example.file)
        if path is None:
            continue
        items.append(
            {
                "file": example.file,
                "label": example.label,
                "group": example.group,
                "sizeBytes": path.stat().st_size,
                "needs": needs(example.file),
                "available": is_available(example.file, converters),
                "downloadUrl": f"/api/examples/{example.file}",
            }
        )
    return items


def media_type(file: str) -> str:
    return MEDIA_TYPES.get(file_extension(file), "application/octet-stream")
