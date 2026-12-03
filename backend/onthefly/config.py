"""Server configuration (environment variables, see docs/ARCHITECTURE.md) and static tables."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from . import __version__

PACKAGE_DIR = Path(__file__).resolve().parent
BACKEND_DIR = PACKAGE_DIR.parent
FONTS_DIR = PACKAGE_DIR / "fonts"
ORGANISMS_FILE = PACKAGE_DIR / "data" / "organisms.json"

VERSION = __version__

# Sent with every outgoing request. The tagger sits behind Cloudflare, which rejects Python's default UA.
USER_AGENT = f"OnTheFly/{VERSION} (+https://github.com/PavlopoulosLab/OnTheFly)"

# Extension -> SourceFormat (frontend/src/types.ts). The groups follow the product requirements:
# office texts, spreadsheets ("table", read with python-calamine: no LibreOffice needed), flat text
# (txt/tsv/csv), images, PostScript, XML and PDF.
EXTENSION_FORMATS: dict[str, str] = {
    ".pdf": "pdf",
    ".doc": "office",
    ".docx": "office",
    ".odt": "office",
    ".rtf": "office",
    ".xls": "table",
    ".xlsx": "table",
    ".xlsm": "table",
    ".ods": "table",
    ".txt": "text",
    ".tsv": "text",
    ".csv": "text",
    ".xml": "xml",
    ".bmp": "image",
    ".png": "image",
    ".jpg": "image",
    ".jpeg": "image",
    ".tif": "image",
    ".tiff": "image",
    ".ps": "postscript",
    ".eps": "postscript",
}
ACCEPTED_EXTENSIONS: list[str] = list(EXTENSION_FORMATS)

# Category key -> tagger entity type code (frontend/src/categories.ts). Proteins use the organism's taxid.
CATEGORY_CODES: dict[str, int | None] = {
    "protein": None,
    "chemical": -1,
    "organism": -2,
    "go_bp": -21,
    "go_cc": -22,
    "go_mf": -23,
    "tissue": -25,
    "disease": -26,
    "environment": -27,
    "apo": -28,
    "fypo": -29,
    "mpheno": -30,
    "nbo": -31,
    "mammalian_phenotype": -36,
}

# Where LibreOffice lives when it is installed as a macOS app bundle (not on PATH).
_MAC_SOFFICE = "/Applications/LibreOffice.app/Contents/MacOS/soffice"


def _env_bool(name: str, default: bool) -> bool:
    value = os.environ.get(name, "").strip().lower()
    if not value:
        return default
    return value in ("1", "true", "yes", "on")


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(float(raw)))
    except ValueError:
        return default


def _find_binary(name: str, fallbacks: tuple[str, ...] = ()) -> str | None:
    """Absolute path of an executable (a bare name is looked up on PATH), or None."""
    found = shutil.which(name)
    if found:
        return found
    for candidate in fallbacks:
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def _rapidocr_installed() -> bool:
    """OCR is the Python package rapidocr plus its two model files (checked against pinned SHA-256)."""
    from .ocr import models_ready

    return models_ready()


@dataclass(frozen=True)
class Converters:
    """The optional converters: LibreOffice and Ghostscript paths (None = not installed), RapidOCR present."""

    soffice: str | None
    gs: str | None
    rapidocr: bool = False

    @property
    def libreoffice(self) -> bool:
        return self.soffice is not None

    @property
    def ocr(self) -> bool:
        return self.rapidocr

    @property
    def ghostscript(self) -> bool:
        return self.gs is not None

    @classmethod
    def detect(cls) -> "Converters":
        return cls(
            soffice=_find_binary(os.environ.get("SOFFICE_BIN", "soffice"), (_MAC_SOFFICE,)),
            gs=_find_binary(os.environ.get("GS_BIN", "gs")),
            rapidocr=_rapidocr_installed(),
        )


@dataclass(frozen=True)
class Settings:
    max_file_mb: int = 50
    max_files: int = 30
    storage_dir: Path = field(default_factory=lambda: Path(tempfile.gettempdir()) / "onthefly")
    retention_hours: int = 24
    # Time limits of one document (seconds): converting it to PDF, and annotating it.
    convert_timeout_s: int = 120
    annotate_timeout_s: int = 120
    # Office texts (.doc, .docx, .odt, .rtf) and spreadsheets (.xls, .xlsx, .xlsm, .ods) are refused above these
    # sizes (MB): they expand a lot when converted and laid out, so large ones are slow and memory-hungry.
    max_office_mb: int = 10
    max_spreadsheet_mb: int = 5
    # NCBI E-utilities, for PubMed / PubMed Central searches (Entrez syntax); an API key raises NCBI's rate limit.
    entrez_url: str = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
    ncbi_api_key: str | None = None
    static_dir: Path = BACKEND_DIR.parent / "frontend" / "dist"
    examples_dir: Path = BACKEND_DIR.parent / "examples"
    # Total size of everything under storage_dir; new documents are refused (HTTP 507) beyond it.
    max_storage_mb: int = 10240
    # Largest converted PDF that is kept (LibreOffice/OCR output can be much larger than the input).
    max_pdf_mb: int = 100
    tagger_url: str = "https://tagger.jensenlab.org"
    string_url: str = "https://string-db.org"
    flame_url: str = "https://flame-enrich.org"
    # Public address of Flame when it differs from flame_url (e.g. flame_url is an internal address);
    # workspace links Flame returns must point to one of these two hosts.
    flame_public_url: str | None = None
    # Europe PMC REST service, for articles by PubMed ID, PMC ID or DOI.
    europepmc_url: str = "https://www.ebi.ac.uk/europepmc/webservices/rest"
    # Network viewers of the Pavlopoulos Lab, for co-occurrence networks.
    norma_url: str = "https://normaviz.org"
    # JensenLab API (DISEASES, TISSUES, knowledge channels), for known associations.
    jensenlab_api_url: str = "https://api.jensenlab.org"
    # g:Profiler, for gene id mapping (Entrez, UniProt, HGNC) and orthologs.
    gprofiler_url: str = "https://biit.cs.ut.ee/gprofiler"
    arena3d_url: str = "https://www.arena3d.org"
    # Interactive API documentation at /api/docs (loads Swagger UI from a CDN).
    api_docs: bool = False
    # Per-client request limits (main.RATE_LIMITS, main.CLIENT_CONVERSIONS).
    rate_limits: bool = True
    converters: Converters = field(default_factory=Converters.detect)

    @property
    def max_file_bytes(self) -> int:
        return self.max_file_mb * 1024 * 1024

    def max_bytes_for(self, ext: str) -> int:
        """Largest accepted upload for a file extension (bytes)."""
        fmt = EXTENSION_FORMATS.get(ext)
        mb = self.max_file_mb
        if fmt == "office":
            mb = min(mb, self.max_office_mb)
        elif fmt == "table":
            mb = min(mb, self.max_spreadsheet_mb)
        return mb * 1024 * 1024

    @property
    def max_storage_bytes(self) -> int:
        return self.max_storage_mb * 1024 * 1024

    @property
    def max_pdf_bytes(self) -> int:
        return self.max_pdf_mb * 1024 * 1024

    @classmethod
    def from_env(cls) -> "Settings":
        storage = os.environ.get("ONTHEFLY_STORAGE_DIR", "").strip()
        static = os.environ.get("ONTHEFLY_STATIC_DIR", "").strip()
        static_dir = Path(static) if static else BACKEND_DIR.parent / "frontend" / "dist"
        if not static_dir.is_absolute():
            static_dir = (BACKEND_DIR / static_dir).resolve()
        examples = os.environ.get("ONTHEFLY_EXAMPLES_DIR", "").strip()
        examples_dir = Path(examples) if examples else BACKEND_DIR.parent / "examples"
        if not examples_dir.is_absolute():
            examples_dir = (BACKEND_DIR / examples_dir).resolve()
        public = os.environ.get("FLAME_PUBLIC_URL", "").strip().rstrip("/")
        return cls(
            max_file_mb=_env_int("ONTHEFLY_MAX_FILE_MB", 50),
            max_files=_env_int("ONTHEFLY_MAX_FILES", 30),
            storage_dir=Path(storage) if storage else Path(tempfile.gettempdir()) / "onthefly",
            retention_hours=_env_int("ONTHEFLY_RETENTION_HOURS", 24),
            convert_timeout_s=_env_int("ONTHEFLY_CONVERT_TIMEOUT_S", 120, minimum=5),
            annotate_timeout_s=_env_int("ONTHEFLY_ANNOTATE_TIMEOUT_S", 120, minimum=20),
            max_office_mb=_env_int("ONTHEFLY_MAX_OFFICE_MB", 10),
            max_spreadsheet_mb=_env_int("ONTHEFLY_MAX_SPREADSHEET_MB", 5),
            entrez_url=os.environ.get("ENTREZ_URL", "https://eutils.ncbi.nlm.nih.gov/entrez/eutils").rstrip("/"),
            ncbi_api_key=os.environ.get("NCBI_API_KEY", "").strip() or None,
            static_dir=static_dir,
            examples_dir=examples_dir,
            max_storage_mb=_env_int("ONTHEFLY_MAX_STORAGE_MB", 10240),
            max_pdf_mb=_env_int("ONTHEFLY_MAX_PDF_MB", 100),
            tagger_url=os.environ.get("TAGGER_URL", "https://tagger.jensenlab.org").rstrip("/"),
            string_url=os.environ.get("STRING_URL", "https://string-db.org").rstrip("/"),
            flame_url=os.environ.get("FLAME_URL", "https://flame-enrich.org").rstrip("/"),
            flame_public_url=public or None,
            europepmc_url=os.environ.get("EUROPEPMC_URL", "https://www.ebi.ac.uk/europepmc/webservices/rest").rstrip("/"),
            norma_url=os.environ.get("NORMA_URL", "https://normaviz.org").rstrip("/"),
            jensenlab_api_url=os.environ.get("JENSENLAB_API_URL", "https://api.jensenlab.org").rstrip("/"),
            gprofiler_url=os.environ.get("GPROFILER_URL", "https://biit.cs.ut.ee/gprofiler").rstrip("/"),
            arena3d_url=os.environ.get("ARENA3D_URL", "https://www.arena3d.org").rstrip("/"),
            api_docs=_env_bool("ONTHEFLY_API_DOCS", False),
            rate_limits=_env_bool("ONTHEFLY_RATE_LIMITS", True),
            converters=Converters.detect(),
        )


@lru_cache(maxsize=1)
def load_organisms() -> list[dict]:
    """Organisms offered in the UI: [{taxid, species, common, inFlame}]."""
    with ORGANISMS_FILE.open(encoding="utf-8") as fh:
        return json.load(fh)


@lru_cache(maxsize=1)
def organisms_by_taxid() -> dict[int, dict]:
    return {int(o["taxid"]): o for o in load_organisms()}
