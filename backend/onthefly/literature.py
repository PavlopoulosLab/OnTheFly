"""Articles from Europe PMC by PubMed ID, PMC ID or DOI (POST /api/documents/literature).

Open-access articles in Europe PMC come with their full text (JATS XML: title, abstract, sections, figure and
table captions); for the others the title and abstract are used. Only the fixed Europe PMC REST service is
contacted (EUROPEPMC_URL), with a timeout and a size limit; the result becomes a text document.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from urllib.parse import quote

import httpx

from .config import USER_AGENT

TIMEOUT = httpx.Timeout(45.0, connect=15.0)
MAX_RESPONSE_BYTES = 30 * 1024 * 1024
MAX_ID_CHARS = 300

HELP = "Enter a PubMed ID (e.g. 28630039), a PMC ID (e.g. PMC5476803) or a DOI (e.g. 10.1038/ncomms15794)."


class LiteratureError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass
class Article:
    name: str
    text: str
    full_text: bool
    warnings: list[str] = field(default_factory=list)


_URL_PATTERNS = [
    (re.compile(r"pubmed\.ncbi\.nlm\.nih\.gov/(\d{1,9})", re.I), "pmid"),
    (re.compile(r"ncbi\.nlm\.nih\.gov/pmc/articles/(PMC\d{1,10})", re.I), "pmcid"),
    (re.compile(r"pmc\.ncbi\.nlm\.nih\.gov/articles/(PMC\d{1,10})", re.I), "pmcid"),
    (re.compile(r"europepmc\.org/(?:article|abstract)/MED/(\d{1,9})", re.I), "pmid"),
    (re.compile(r"europepmc\.org/(?:article|abstract)/PMC/(PMC\d{1,10})", re.I), "pmcid"),
    (re.compile(r"doi\.org/(10\.\d{4,9}/\S+)", re.I), "doi"),
]


def parse_identifier(raw: str) -> tuple[str, str]:
    """('pmid' | 'pmcid' | 'doi', value) for an identifier or an article URL; LiteratureError otherwise."""
    s = (raw or "").strip()
    if not s or len(s) > MAX_ID_CHARS:
        raise LiteratureError(422, HELP)
    for pattern, kind in _URL_PATTERNS:
        m = pattern.search(s)
        if m:
            value = m.group(1)
            return kind, value.upper() if kind == "pmcid" else value.rstrip(".,;)")
    if m := re.fullmatch(r"(?:PMC(?:ID)?:?\s*)?(PMC\d{1,10})", s, re.I):
        return "pmcid", m.group(1).upper()
    if m := re.fullmatch(r"(?:PMID:?\s*)?(\d{1,9})", s, re.I):
        return "pmid", m.group(1)
    if m := re.fullmatch(r"(?:doi:?\s*)?(10\.\d{4,9}/\S+)", s, re.I):
        return "doi", m.group(1).rstrip(".,;)")
    raise LiteratureError(422, HELP)


def search_query(kind: str, value: str) -> str:
    if kind == "pmid":
        return f"EXT_ID:{value} AND SRC:MED"
    if kind == "pmcid":
        return f"PMCID:{value}"
    return f'DOI:"{value.replace(chr(34), "")}"'


# ------------------------------------------------------------------------------------------ JATS → text


def _text(el: ET.Element | None) -> str:
    if el is None:
        return ""
    return re.sub(r"\s+", " ", "".join(el.itertext())).strip()


def _section(sec: ET.Element, depth: int, out: list[str]) -> None:
    title = _text(sec.find("title"))
    if title:
        out.append(("#" * min(depth, 3)) + " " + title if depth > 1 else title.upper())
    for child in sec:
        tag = child.tag.split("}")[-1]
        if tag == "p":
            if text := _text(child):
                out.append(text)
        elif tag == "sec":
            _section(child, depth + 1, out)
        elif tag in ("fig", "table-wrap"):
            label = _text(child.find("label"))
            caption = _text(child.find("caption"))
            if caption:
                out.append(f"[{label or ('Figure' if tag == 'fig' else 'Table')}] {caption}")
        elif tag in ("list",):
            for item in child.iter():
                if item.tag.split("}")[-1] == "list-item" and (text := _text(item)):
                    out.append(f"• {text}")


def jats_to_text(xml: bytes) -> tuple[str, str]:
    """(title, text) of a JATS article: title, abstract, body sections, figure/table captions (no references)."""
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as exc:
        raise LiteratureError(502, "Europe PMC returned a full text that could not be read.") from exc
    title = _text(root.find(".//front//article-title"))
    out: list[str] = [title] if title else []
    for abstract in root.findall(".//front//abstract"):
        if abstract.get("abstract-type") in ("graphical", "teaser"):
            continue
        out.append("ABSTRACT")
        for p in abstract.iter():
            tag = p.tag.split("}")[-1]
            if tag == "title" and (t := _text(p)) and t.lower() != "abstract":
                out.append(t)
            elif tag == "p" and (t := _text(p)):
                out.append(t)
    body = root.find(".//body")
    if body is not None:
        for child in body:
            tag = child.tag.split("}")[-1]
            if tag == "sec":
                _section(child, 1, out)
            elif tag == "p" and (t := _text(child)):
                out.append(t)
            elif tag in ("fig", "table-wrap"):
                if caption := _text(child.find("caption")):
                    out.append(f"[{_text(child.find('label')) or 'Figure'}] {caption}")
    for floats in root.findall(".//floats-group"):
        _section(floats, 2, out)
    return title, "\n\n".join(out)


def _journal(r: dict) -> str:
    info = r.get("journalInfo") or {}
    return r.get("journalTitle") or (info.get("journal") or {}).get("title") or ""


def _year(r: dict) -> str:
    return str(r.get("pubYear") or (r.get("journalInfo") or {}).get("yearOfPublication") or "")


def _abstract_text(r: dict) -> str:
    parts = [r.get("title") or ""]
    byline = "; ".join(x for x in [r.get("authorString"), _journal(r), _year(r)] if x)
    if byline:
        parts.append(byline)
    ids = ", ".join(x for x in [f"PMID {r['pmid']}" if r.get("pmid") else "", r.get("pmcid") or "", f"doi:{r['doi']}" if r.get("doi") else ""] if x)
    if ids:
        parts.append(ids)
    abstract = re.sub(r"<[^>]+>", " ", r.get("abstractText") or "")
    parts.append("ABSTRACT")
    parts.append(re.sub(r"\s+", " ", abstract).strip() or "(No abstract is available for this record.)")
    return "\n\n".join(p for p in parts if p)


def article_name(r: dict, title: str = "") -> str:
    author = (r.get("authorString") or "").split(",")[0].strip()
    surname = author.split(" ")[0] if author else ""
    year = _year(r)
    head = " ".join(x for x in [surname, year] if x)
    t = (title or r.get("title") or "").rstrip(".").replace("/", "-").replace("\\", "-")
    if len(t) > 70:
        t = t[:69].rstrip() + "…"
    ident = r.get("pmcid") or (f"PMID {r['pmid']}" if r.get("pmid") else "")
    name = f"{head} – {t}" if head and t else (t or head or ident or "Article")
    return f"{name} ({ident})" if ident else name


# ------------------------------------------------------------------------------------------ fetching


async def _get(client: httpx.AsyncClient, url: str, params: dict | None = None, accept: str = "application/json") -> httpx.Response:
    async with client.stream("GET", url, params=params, headers={"Accept": accept}) as response:
        size = 0
        chunks: list[bytes] = []
        async for chunk in response.aiter_bytes():
            size += len(chunk)
            if size > MAX_RESPONSE_BYTES:
                raise LiteratureError(413, "The article is too large to open.")
            chunks.append(chunk)
        # aiter_bytes() already decoded gzip/deflate: keep only the content type.
        content_type = response.headers.get("content-type", "")
        return httpx.Response(response.status_code, content=b"".join(chunks), headers={"content-type": content_type})


async def fetch_article(base_url: str, raw_id: str) -> Article:
    kind, value = parse_identifier(raw_id)
    headers = {"User-Agent": USER_AGENT}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:
            search = await _get(
                client,
                f"{base_url}/search",
                {"query": search_query(kind, value), "resultType": "core", "format": "json", "pageSize": "1"},
            )
            if search.status_code != 200:
                raise LiteratureError(502, f"Europe PMC returned HTTP {search.status_code}. Please try again later.")
            try:
                results = search.json().get("resultList", {}).get("result", [])
            except ValueError as exc:
                raise LiteratureError(502, "Europe PMC returned an unreadable answer.") from exc
            if not results:
                raise LiteratureError(404, f"No article was found in Europe PMC for {value}.")
            r = results[0]
            pmcid = r.get("pmcid")
            why = "the full text of this article is not open access in Europe PMC"
            if pmcid and (r.get("isOpenAccess") == "Y" or r.get("inEPMC") == "Y"):
                try:
                    full = await _get(client, f"{base_url}/{quote(pmcid)}/fullTextXML", accept="application/xml")
                except (httpx.TimeoutException, httpx.TransportError):
                    full = None
                if full is not None and full.status_code == 200 and full.content:
                    title, text = jats_to_text(full.content)
                    if len(text) > 200:
                        return Article(name=article_name(r, title), text=text, full_text=True)
                status = f" (HTTP {full.status_code})" if full is not None and full.status_code != 200 else ""
                why = f"Europe PMC could not deliver the full text right now{status}; try again later for the full article"
            return Article(
                name=article_name(r),
                text=_abstract_text(r),
                full_text=False,
                warnings=[f"Only the title and abstract are shown: {why}."],
            )
    except httpx.TimeoutException as exc:
        raise LiteratureError(504, "Europe PMC did not answer in time. Please try again.") from exc
    except httpx.HTTPError as exc:  # connection, protocol, decoding or redirect errors
        raise LiteratureError(502, "Europe PMC could not be reached. Please try again later.") from exc


# ------------------------------------------------------------------------------------------ preview

PREVIEW_CHARS = 1500


def _preview(r: dict) -> dict | None:
    pmid, pmcid, doi = r.get("pmid") or "", r.get("pmcid") or "", r.get("doi") or ""
    ident = pmcid or pmid or doi
    if not ident:
        return None  # nothing OnTheFly could fetch the article by
    abstract = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", r.get("abstractText") or "")).strip()
    authors = (r.get("authorString") or "").strip()
    if len(authors) > 200:
        authors = authors[:199].rstrip(", ") + "…"
    return {
        "id": ident,
        "pmid": pmid or None,
        "pmcid": pmcid or None,
        "doi": doi or None,
        "title": re.sub(r"<[^>]+>", "", r.get("title") or "").strip() or "(untitled)",
        "authors": authors,
        "journal": _journal(r),
        "year": _year(r),
        "abstract": abstract[:PREVIEW_CHARS] + ("…" if len(abstract) > PREVIEW_CHARS else ""),
        "openAccess": bool(pmcid) and (r.get("isOpenAccess") == "Y" or r.get("inEPMC") == "Y"),
        "source": r.get("source") or "",
    }


async def preview_article(base_url: str, raw_id: str) -> dict:
    """Title, authors, journal, year and abstract of one article (PubMed ID, PMC ID, DOI or link), before adding it."""
    kind, value = parse_identifier(raw_id)
    headers = {"User-Agent": USER_AGENT}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:
            search = await _get(
                client,
                f"{base_url}/search",
                {"query": search_query(kind, value), "resultType": "core", "format": "json", "pageSize": "1"},
            )
            if search.status_code != 200:
                raise LiteratureError(502, f"Europe PMC returned HTTP {search.status_code}. Please try again later.")
            try:
                results = search.json().get("resultList", {}).get("result", []) or []
            except (ValueError, AttributeError) as exc:
                raise LiteratureError(502, "Europe PMC returned an unreadable answer.") from exc
    except httpx.TimeoutException as exc:
        raise LiteratureError(504, "Europe PMC did not answer in time. Please try again.") from exc
    except httpx.HTTPError as exc:  # connection, protocol, decoding or redirect errors
        raise LiteratureError(502, "Europe PMC could not be reached. Please try again later.") from exc
    preview = _preview(results[0]) if results and isinstance(results[0], dict) else None
    if preview is None:
        raise LiteratureError(404, f"No article was found in Europe PMC for {value}.")
    return preview
