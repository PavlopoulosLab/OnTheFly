"""Turn every accepted input format into a PDF (see the conversion table in docs/ARCHITECTURE.md).

All functions here are blocking; the API runs them in a worker thread. External tools are started with
argument lists (never a shell), inside the document's own directory, using fixed file names
(original.<ext>, document.pdf), with a timeout.
"""

from __future__ import annotations

import codecs
import csv
import io
import logging
import os
import re
import shutil
import signal
import struct
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from xml.dom import minidom
from xml.parsers.expat import ExpatError

from fpdf import FPDF
from fpdf.fonts import FontFace
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from .config import EXTENSION_FORMATS, FONTS_DIR, Converters

log = logging.getLogger(__name__)

PDF_NAME = "document.pdf"

OCR_WARNING = "OCR was used: recognition errors are possible."

# Rendering caps for the pure-Python text renderer (fpdf2 does about 300 text pages per second).
MAX_TEXT_CHARS = 3_000_000
MAX_TABLE_CELLS = 60_000
MAX_TABLE_COLUMNS_PER_BAND = 14
MAX_CELL_LINES = 12
LOW_DPI = 150


class ConversionError(Exception):
    """A conversion that cannot succeed; `status` is the HTTP status to report (415, 422, 503)."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass
class ConversionResult:
    pdf_path: Path
    source_format: str
    warnings: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------------------------------
# Content sniffing
# ---------------------------------------------------------------------------------------------------

_OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_ZIP = b"PK\x03\x04"


def _looks_like(ext: str, head: bytes) -> bool:
    """Cheap magic-byte check that the content matches the extension."""
    stripped = head.lstrip(b"\xef\xbb\xbf \t\r\n")
    if ext == ".pdf":
        return b"%PDF-" in head[:1024]
    if ext in (".docx", ".xlsx", ".odt", ".ods"):
        return head.startswith(_ZIP)
    if ext == ".doc":
        # Old Word files; Word also saves RTF/HTML under .doc, which LibreOffice opens fine.
        return head.startswith(_OLE) or stripped.startswith((b"{\\rtf", b"<"))
    if ext == ".xls":
        return head.startswith(_OLE) or stripped.startswith(b"<")  # BIFF or Excel XML/HTML
    if ext == ".rtf":
        return stripped.startswith(b"{\\rtf")
    if ext == ".png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if ext == ".bmp":
        return head.startswith(b"BM")
    if ext in (".tif", ".tiff"):
        return head.startswith((b"II*\x00", b"MM\x00*"))
    if ext == ".ps":
        return head.startswith((b"%!", b"\x04%!"))
    if ext == ".eps":
        return head.startswith((b"%!", b"\xc5\xd0\xd3\xc6"))
    if ext in (".txt", ".csv", ".tsv", ".xml"):
        return not _looks_binary(head)
    return False


def _looks_binary(head: bytes) -> bool:
    if head.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE, codecs.BOM_UTF8)):
        return False
    if _utf16_without_bom(head):
        return False
    if b"\x00" in head:
        return True
    # Known binary signatures that should never be named .txt/.csv.
    return head.startswith((b"%PDF", _ZIP, _OLE, b"\x89PNG", b"\xff\xd8\xff", b"GIF8"))


def _utf16_without_bom(head: bytes) -> str | None:
    """'utf-16-le' / 'utf-16-be' when the bytes look like BOM-less UTF-16 text."""
    sample = head[:4096]
    if len(sample) < 8:
        return None
    even_zeros = sample[0::2].count(0)
    odd_zeros = sample[1::2].count(0)
    half = len(sample) / 2
    if odd_zeros > 0.4 * half and even_zeros < 0.05 * half:
        return "utf-16-le"
    if even_zeros > 0.4 * half and odd_zeros < 0.05 * half:
        return "utf-16-be"
    return None


def check_content(path: Path, ext: str) -> None:
    """Raise ConversionError 415/422 when the file is empty or its content does not match the extension."""
    with path.open("rb") as fh:
        head = fh.read(8192)
    if not head:
        raise ConversionError(422, "The file is empty.")
    if not _looks_like(ext, head):
        raise ConversionError(
            415, f"The file's content does not look like a {ext} file. Check that it is not damaged or misnamed."
        )


# ---------------------------------------------------------------------------------------------------
# Text decoding
# ---------------------------------------------------------------------------------------------------

_BAD_CONTROLS = re.compile(r"[\x00-\x08\x0b\x0e-\x1f\x7f]")


def decode_text(data: bytes) -> str:
    """Decode a text file: BOMs (UTF-8, UTF-16, UTF-32), BOM-less UTF-16, UTF-8, then cp1252/latin-1.

    Newlines are normalised to "\\n"; control characters other than tab, newline and form feed are removed.
    """
    if data.startswith(codecs.BOM_UTF8):
        text = data[3:].decode("utf-8", errors="replace")
    elif data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        text = data.decode("utf-32", errors="replace")
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        text = data.decode("utf-16", errors="replace")
    elif enc := _utf16_without_bom(data):
        text = data.decode(enc, errors="replace")
    else:
        for encoding in ("utf-8", "cp1252"):
            try:
                text = data.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        else:
            text = data.decode("latin-1")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return _BAD_CONTROLS.sub("", text)


# ---------------------------------------------------------------------------------------------------
# Pure-Python rendering (fpdf2 + bundled DejaVu fonts)
# ---------------------------------------------------------------------------------------------------

SANS = "DejaVuSans"
MONO = "DejaVuSansMono"
_MARGIN = 15  # mm


def _new_pdf() -> FPDF:
    pdf = FPDF(unit="mm", format="A4")
    pdf.add_font(SANS, "", str(FONTS_DIR / "DejaVuSans.ttf"))
    pdf.add_font(SANS, "B", str(FONTS_DIR / "DejaVuSans-Bold.ttf"))
    pdf.add_font(MONO, "", str(FONTS_DIR / "DejaVuSansMono.ttf"))
    pdf.set_margins(_MARGIN, _MARGIN, _MARGIN)
    pdf.set_auto_page_break(True, margin=_MARGIN)
    pdf.set_creator("OnTheFly 3.0")
    return pdf


def _cap_text(text: str, warnings: list[str]) -> str:
    if len(text) > MAX_TEXT_CHARS:
        warnings.append(
            f"The text is very long; only the first {MAX_TEXT_CHARS:,} characters are shown and annotated."
        )
        cut = text.rfind("\n", 0, MAX_TEXT_CHARS)
        text = text[: cut if cut > MAX_TEXT_CHARS // 2 else MAX_TEXT_CHARS]
    return text


def _is_preformatted(text: str) -> bool:
    """Whether a plain text depends on character alignment (columns, tabs, ASCII art) -> monospace."""
    lines = [ln for ln in text.split("\n")[:2000] if ln.strip()]
    if not lines:
        return False
    aligned = sum(1 for ln in lines if "\t" in ln or re.search(r"\S {3,}\S", ln) or ln.startswith("    "))
    return aligned / len(lines) >= 0.2


def _write_lines(pdf: FPDF, text: str, mono: bool) -> None:
    """Write text with wrapping; form feeds start a new page."""
    font, size = (MONO, 9.5) if mono else (SANS, 10.5)
    line_height = size * 0.3528 * 1.35  # pt -> mm, with leading
    for segment in text.split("\f"):
        pdf.add_page()
        pdf.set_font(font, size=size)
        if mono:
            segment = segment.expandtabs(8)
        if segment:
            # align="L": justified text would stretch word spacing in pdf.js's text layer.
            pdf.multi_cell(0, line_height, segment, align="L", new_x="LMARGIN", new_y="NEXT")


def render_text_pdf(text: str, out: Path, mono: bool | None = None) -> list[str]:
    """Render plain text to a PDF. Monospace when the layout depends on alignment."""
    warnings: list[str] = []
    text = _cap_text(text, warnings)
    pdf = _new_pdf()
    _write_lines(pdf, text, _is_preformatted(text) if mono is None else mono)
    pdf.output(str(out))
    return warnings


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
    pretty, ok = pretty_xml(text)
    warnings = [] if ok else ["The XML is not well-formed; it is shown as plain text."]
    warnings += render_text_pdf(pretty, out, mono=True)
    return warnings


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


def _font_size_for(columns: int) -> float:
    return 9 if columns <= 6 else 8 if columns <= 10 else 7


def render_table_pdf(text: str, ext: str, out: Path) -> list[str]:
    """Render CSV/TSV as a readable table: wrapped cells, header row repeated on every page,
    landscape for wide tables, very wide tables split into bands of columns."""
    warnings: list[str] = []
    rows = parse_table(text, ext)
    if not rows:
        return render_text_pdf(text, out)
    ncols = max(len(r) for r in rows)
    if ncols == 1:
        # Not really a table: show the lines as text.
        return render_text_pdf("\n".join(r[0] if r else "" for r in rows), out)

    max_rows = max(2, MAX_TABLE_CELLS // ncols)
    if len(rows) > max_rows:
        warnings.append(
            f"The table is very large; only the first {max_rows - 1:,} of {len(rows) - 1:,} data rows are shown and annotated."
        )
        rows = rows[:max_rows]
    rows = [r + [""] * (ncols - len(r)) for r in rows]

    pdf = _new_pdf()
    bands = [(s, min(s + MAX_TABLE_COLUMNS_PER_BAND, ncols)) for s in range(0, ncols, MAX_TABLE_COLUMNS_PER_BAND)]
    for start, end in bands:
        band_cols = end - start
        landscape = band_cols > 5
        pdf.add_page(orientation="L" if landscape else "P")
        size = _font_size_for(band_cols)
        pdf.set_font(SANS, size=size)
        if len(bands) > 1:
            pdf.set_font(SANS, "B", size=size)
            pdf.cell(0, size * 0.6, f"Columns {start + 1}-{end} of {ncols}", new_x="LMARGIN", new_y="NEXT")
            pdf.ln(1)
            pdf.set_font(SANS, size=size)

        # Column widths follow the typical (90th percentile, capped) content width, and are never
        # narrower than the longest word of the header, so short columns stay narrow and headers unbroken.
        usable = pdf.epw
        desired = []
        for c in range(start, end):
            widths_mm = sorted(pdf.get_string_width(r[c][:80]) for r in rows[1:300]) or [0.0]
            typical = min(widths_mm[int(len(widths_mm) * 0.9)], usable / 3)
            pdf.set_font(SANS, "B", size=size)
            header = max((pdf.get_string_width(w) for w in rows[0][c].split()), default=0.0)
            pdf.set_font(SANS, size=size)
            desired.append(max(typical, header, 6.0) + 2.5)
        scale = usable / sum(desired)
        widths = [w * scale for w in desired]
        # Keep every row shorter than a page: limit each cell to MAX_CELL_LINES wrapped lines.
        char_mm = size * 0.3528 * 0.55
        limits = [max(8, int(w / char_mm) * MAX_CELL_LINES) for w in widths]

        line_height = size * 0.3528 * 1.3
        with pdf.table(
            col_widths=tuple(widths),
            width=usable,
            first_row_as_headings=True,
            line_height=line_height,
            text_align="LEFT",
            headings_style=FontFace(emphasis="BOLD", fill_color=(235, 235, 235)),
            borders_layout="HORIZONTAL_LINES",
            padding=0.8,
        ) as table:
            for r in rows:
                row = table.row()
                for c, limit in zip(range(start, end), limits):
                    cell = r[c]
                    row.cell(cell if len(cell) <= limit else cell[: limit - 1] + "…")
    pdf.output(str(out))
    return warnings


# ---------------------------------------------------------------------------------------------------
# Images: resolution
# ---------------------------------------------------------------------------------------------------


def image_dpi(path: Path) -> float | None:
    """Horizontal resolution stored in a PNG/JPEG/BMP/TIFF header, or None when absent."""
    try:
        with path.open("rb") as fh:
            head = fh.read(256 * 1024)
    except OSError:
        return None
    try:
        if head.startswith(b"\x89PNG"):
            i = head.find(b"pHYs")
            if i >= 0:
                x, _y, unit = struct.unpack(">IIB", head[i + 4 : i + 13])
                return x * 0.0254 if unit == 1 and x else None
        elif head.startswith(b"\xff\xd8"):
            i = head.find(b"JFIF\x00")
            if i >= 0:
                unit, x, _y = struct.unpack(">BHH", head[i + 7 : i + 12])
                if x and unit == 1:
                    return float(x)
                if x and unit == 2:
                    return x * 2.54
            return _exif_dpi(head)
        elif head.startswith(b"BM"):
            x = struct.unpack("<i", head[38:42])[0]
            return x * 0.0254 if x > 0 else None
        elif head.startswith((b"II*\x00", b"MM\x00*")):
            return _tiff_dpi(head, 0)
    except (struct.error, IndexError):
        return None
    return None


def _exif_dpi(head: bytes) -> float | None:
    i = head.find(b"Exif\x00\x00")
    return _tiff_dpi(head, i + 6) if i >= 0 else None


def _tiff_dpi(buf: bytes, base: int) -> float | None:
    """XResolution (tag 282) and ResolutionUnit (296) from the first IFD of a TIFF structure at `base`."""
    order = "<" if buf[base : base + 2] == b"II" else ">"
    (ifd,) = struct.unpack(order + "I", buf[base + 4 : base + 8])
    (count,) = struct.unpack(order + "H", buf[base + ifd : base + ifd + 2])
    xres, unit = None, 2
    for k in range(count):
        entry = base + ifd + 2 + 12 * k
        tag, typ, _n, value = struct.unpack(order + "HHI4s", buf[entry : entry + 12])
        if tag == 282 and typ == 5:
            (off,) = struct.unpack(order + "I", value)
            num, den = struct.unpack(order + "II", buf[base + off : base + off + 8])
            xres = num / den if den else None
        elif tag == 296:
            unit = struct.unpack(order + "H", value[:2])[0]
    if not xres:
        return None
    return xres if unit == 2 else xres * 2.54 if unit == 3 else None


# ---------------------------------------------------------------------------------------------------
# External tools
# ---------------------------------------------------------------------------------------------------


def _run(args: list[str], cwd: Path, timeout: int, what: str) -> subprocess.CompletedProcess:
    """Run a converter in its own process group; kill the whole group on timeout."""
    env = {**os.environ, "HOME": str(cwd)}  # keep tools from writing into the server user's home
    proc = subprocess.Popen(
        args,
        cwd=cwd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
        env=env,
    )
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            proc.kill()
        proc.communicate()
        raise ConversionError(422, f"{what} took longer than {timeout} seconds and was stopped.") from None
    return subprocess.CompletedProcess(args, proc.returncode, out, err)


def _last_line(data: bytes) -> str:
    lines = [ln.strip() for ln in data.decode("utf-8", errors="replace").splitlines() if ln.strip()]
    return lines[-1][:300] if lines else ""


def _libreoffice(src: Path, doc_dir: Path, conv: Converters, timeout: int) -> Path:
    if not conv.soffice:
        raise ConversionError(
            503, "Office documents and spreadsheets need LibreOffice, which is not installed on this server."
        )
    # A private profile per conversion: parallel conversions cannot share one, and no state is kept.
    with tempfile.TemporaryDirectory(prefix="lo-profile-", dir=doc_dir) as profile:
        args = [
            conv.soffice,
            f"-env:UserInstallation={Path(profile).as_uri()}",
            "--headless",
            "--norestore",
            "--nologo",
            "--nodefault",
            "--nolockcheck",
            "--convert-to",
            "pdf",
            "--outdir",
            str(doc_dir),
            src.name,
        ]
        result = _run(args, doc_dir, timeout, "LibreOffice")
    produced = doc_dir / (src.stem + ".pdf")
    if result.returncode != 0 or not produced.is_file() or produced.stat().st_size == 0:
        detail = _last_line(result.stderr) or _last_line(result.stdout)
        raise ConversionError(
            422, "LibreOffice could not convert this file" + (f": {detail}" if detail else ". It may be damaged.")
        )
    target = doc_dir / PDF_NAME
    produced.replace(target)
    return target


def _ocr(src_name: str, out_name: str, doc_dir: Path, conv: Converters, timeout: int, options: list[str]) -> None:
    args = [conv.ocrmypdf, "--output-type", "pdf", "--quiet", *options, src_name, out_name]
    result = _run(args, doc_dir, timeout, "OCR")
    if result.returncode != 0 or not (doc_dir / out_name).is_file():
        detail = _last_line(result.stderr)
        raise ConversionError(422, "OCR failed" + (f": {detail}" if detail else "."))


def _ghostscript(src: Path, doc_dir: Path, conv: Converters, timeout: int) -> Path:
    if not conv.gs:
        raise ConversionError(503, "PostScript files need Ghostscript, which is not installed on this server.")
    args = [conv.gs, "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-sDEVICE=pdfwrite"]
    if src.suffix.lower() == ".eps":
        args.append("-dEPSCrop")
    args += [f"-sOutputFile={PDF_NAME}", src.name]
    result = _run(args, doc_dir, timeout, "Ghostscript")
    target = doc_dir / PDF_NAME
    if result.returncode != 0 or not target.is_file() or target.stat().st_size == 0:
        detail = _last_line(result.stderr) or _last_line(result.stdout)
        raise ConversionError(422, "Ghostscript could not convert this file" + (f": {detail}" if detail else "."))
    return target


# ---------------------------------------------------------------------------------------------------
# PDF checks
# ---------------------------------------------------------------------------------------------------


@dataclass
class PdfCheck:
    pages: int
    has_text: bool
    warnings: list[str]


def inspect_pdf(path: Path, sample_pages: int = 20) -> PdfCheck:
    """Validate a PDF with pypdf. Raises ConversionError 422 for damaged or password-protected files."""
    warnings: list[str] = []
    try:
        reader = PdfReader(str(path), strict=False)
        if reader.is_encrypted:
            try:
                if not reader.decrypt(""):
                    raise ConversionError(422, "This PDF is password-protected. Remove the password and upload it again.")
            except ConversionError:
                raise
            except Exception:
                # AES encryption needs an optional crypto library; pdf.js can still open files that only
                # carry an owner password, so let it through.
                warnings.append("This PDF is encrypted; if it needs a password it cannot be displayed.")
                return PdfCheck(pages=-1, has_text=True, warnings=warnings)
        pages = len(reader.pages)
    except ConversionError:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError, OSError, struct.error, AttributeError) as exc:
        raise ConversionError(422, f"The PDF file is damaged and cannot be read ({exc.__class__.__name__}).") from exc
    if pages == 0:
        raise ConversionError(422, "The PDF has no pages.")

    chars = 0
    checked = 0
    for page in reader.pages[:sample_pages]:
        checked += 1
        try:
            chars += len(re.sub(r"\s", "", page.extract_text() or ""))
        except Exception:  # text extraction problems are not fatal: pdf.js may still do better
            return PdfCheck(pages=pages, has_text=True, warnings=warnings)
    has_text = chars >= 10 * checked or chars >= 200
    return PdfCheck(pages=pages, has_text=has_text, warnings=warnings)


def _ensure_text_layer(pdf: Path, doc_dir: Path, conv: Converters, timeout: int, warnings: list[str]) -> Path:
    """Validate a PDF; when it has (almost) no text, OCR it if possible, otherwise warn."""
    check = inspect_pdf(pdf)
    warnings.extend(check.warnings)
    if check.has_text:
        return pdf
    if conv.ocr:
        tmp_in = doc_dir / "ocr-input.pdf"
        shutil.copyfile(pdf, tmp_in)
        try:
            # --skip-text: pages that already have text are left alone.
            _ocr(tmp_in.name, PDF_NAME + ".ocr", doc_dir, conv, timeout, ["--skip-text"])
        finally:
            tmp_in.unlink(missing_ok=True)
        (doc_dir / (PDF_NAME + ".ocr")).replace(doc_dir / PDF_NAME)
        warnings.append(OCR_WARNING)
        return doc_dir / PDF_NAME
    warnings.append(
        "This document has no text layer (it is probably scanned) and OCR is not installed on this server, "
        "so no entities can be found."
    )
    return pdf


# ---------------------------------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------------------------------


def convert(src: Path, ext: str, doc_dir: Path, conv: Converters, timeout: int) -> ConversionResult:
    """Convert `src` (doc_dir/original.<ext>) to doc_dir/document.pdf."""
    source_format = EXTENSION_FORMATS.get(ext)
    if source_format is None:
        raise ConversionError(415, f"Files of type {ext or '(no extension)'} are not supported.")
    check_content(src, ext)
    target = doc_dir / PDF_NAME
    warnings: list[str] = []

    if ext == ".pdf":
        shutil.copyfile(src, target)
        _ensure_text_layer(target, doc_dir, conv, timeout, warnings)

    elif source_format in ("office", "table"):
        _libreoffice(src, doc_dir, conv, timeout)
        _ensure_text_layer(target, doc_dir, conv, timeout, warnings)

    elif source_format == "postscript":
        _ghostscript(src, doc_dir, conv, timeout)
        _ensure_text_layer(target, doc_dir, conv, timeout, warnings)

    elif source_format == "image":
        if not conv.ocr:
            raise ConversionError(
                503, "Images need OCR (OCRmyPDF with Tesseract), which is not installed on this server."
            )
        dpi = image_dpi(src)
        if dpi is not None and dpi < LOW_DPI:
            warnings.append(
                f"The image resolution is low ({dpi:.0f} dpi); text recognition may miss or garble words. "
                "Scans of 300 dpi work best."
            )
        # OCRmyPDF refuses images without a resolution; assume a 300 dpi scan then.
        _ocr(src.name, PDF_NAME, doc_dir, conv, timeout, [] if dpi and dpi >= 10 else ["--image-dpi", "300"])
        warnings.append(OCR_WARNING)
        inspect_pdf(target)

    else:  # text, csv/tsv, xml
        text = decode_text(src.read_bytes())
        if not text.strip():
            raise ConversionError(422, "The file contains no text.")
        if ext in (".csv", ".tsv"):
            warnings += render_table_pdf(text, ext, target)
        elif ext == ".xml":
            warnings += render_xml_pdf(text, target)
        else:
            warnings += render_text_pdf(text, target)

    if not target.is_file():
        raise ConversionError(422, "The conversion produced no PDF.")
    return ConversionResult(pdf_path=target, source_format=source_format, warnings=warnings)
