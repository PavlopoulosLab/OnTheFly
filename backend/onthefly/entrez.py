"""Literature search with NCBI Entrez (E-utilities): PubMed or PubMed Central queries in Entrez syntax.

  - esearch: the ids matching a query (e.g. "TP53[Title] AND 2020:2024[dp]"), most relevant first;
  - esummary: title, authors, journal, year and the other ids (PMID, PMC ID, DOI) of one page of results.

The user picks one result; it is then previewed and added through Europe PMC (literature.py), which gives the full
text of open-access articles and otherwise the title and abstract. Only the configured E-utilities address is
contacted; an NCBI API key (NCBI_API_KEY) raises NCBI's rate limit from 3 to 10 requests per second.
"""

from __future__ import annotations

import asyncio
import re
import time

import httpx

from .config import USER_AGENT

TIMEOUT = httpx.Timeout(30.0, connect=10.0)
PAGE_SIZE = 10
MAX_TERM_CHARS = 1000
MAX_START = 990


# NCBI allows 3 requests per second without an API key (10 with one): requests from all users are spaced out.
_lock = asyncio.Lock()
_last = 0.0


async def _get(client: httpx.AsyncClient, url: str, params: dict, api_key: str | None) -> httpx.Response:
    """GET with NCBI's rate limit respected; a 429 is retried twice after a short wait."""
    global _last
    gap = 0.11 if api_key else 0.35
    for attempt in range(3):
        async with _lock:
            wait = _last + gap - time.monotonic()
            if wait > 0:
                await asyncio.sleep(wait)
            _last = time.monotonic()
        r = await client.get(url, params=params)
        if r.status_code != 429:
            return r
        await asyncio.sleep(1.0 + attempt)
    return r


class EntrezError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _year(pubdate: str) -> str:
    m = re.search(r"\b(1[89]\d\d|20\d\d)\b", pubdate or "")
    return m.group(1) if m else ""


def _authors(authors: list) -> str:
    names = [a.get("name", "") for a in authors or [] if isinstance(a, dict) and a.get("authtype", "Author") == "Author"]
    names = [n for n in names if n]
    if len(names) > 3:
        return ", ".join(names[:3]) + " et al."
    return ", ".join(names)


def _summary(db: str, r: dict) -> dict | None:
    ids = {str(a.get("idtype")): str(a.get("value") or "") for a in r.get("articleids") or [] if isinstance(a, dict)}
    pmid = ids.get("pubmed") or ids.get("pmid") or (str(r.get("uid")) if db == "pubmed" else "")
    pmcid = ids.get("pmc") or ""
    if not pmcid:
        m = re.search(r"PMC\d+", ids.get("pmcid", ""))
        pmcid = m.group(0) if m else ""
    if db == "pmc" and not pmcid and r.get("uid"):
        pmcid = f"PMC{r['uid']}"
    ident = pmcid or pmid
    if not ident:
        return None
    return {
        "id": ident,
        "pmid": pmid or None,
        "pmcid": pmcid or None,
        "doi": ids.get("doi") or None,
        "title": re.sub(r"<[^>]+>", "", str(r.get("title") or "")).strip() or "(untitled)",
        "authors": _authors(r.get("authors") or []),
        "journal": str(r.get("fulljournalname") or r.get("source") or ""),
        "year": _year(str(r.get("pubdate") or r.get("epubdate") or "")),
    }


async def search(base_url: str, db: str, term: str, start: int = 0, api_key: str | None = None) -> dict:
    """{"db", "count", "start", "translation", "results": [{id, pmid, pmcid, doi, title, authors, journal, year}]}"""
    term = (term or "").strip()
    if db not in ("pubmed", "pmc"):
        raise EntrezError(422, "Search PubMed or PubMed Central.")
    if not term or len(term) > MAX_TERM_CHARS:
        raise EntrezError(422, "Enter a search, e.g. TP53[Title] AND MDM2[Title] AND 2020:2024[dp].")
    start = max(0, min(int(start), MAX_START))
    common = {"db": db, "retmode": "json", "tool": "OnTheFly"}
    if api_key:
        common["api_key"] = api_key
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, headers={"User-Agent": USER_AGENT}) as client:
            r = await _get(client, f"{base_url}/esearch.fcgi", {**common, "term": term, "retmax": PAGE_SIZE, "retstart": start, "sort": "relevance"}, api_key)
            if r.status_code == 429:
                raise EntrezError(429, "NCBI is busy (too many requests). Please try again in a few seconds.")
            if r.status_code != 200:
                raise EntrezError(502, f"NCBI returned HTTP {r.status_code}. Please try again later.")
            found = r.json().get("esearchresult", {})
            if "ERROR" in found:
                raise EntrezError(422, f"NCBI could not run this search: {found['ERROR']}")
            ids = [str(i) for i in found.get("idlist", [])]
            count = int(found.get("count") or 0)
            translation = str(found.get("querytranslation") or "")
            results: list[dict] = []
            if ids:
                s = await _get(client, f"{base_url}/esummary.fcgi", {**common, "id": ",".join(ids)}, api_key)
                if s.status_code == 429:
                    raise EntrezError(429, "NCBI is busy (too many requests). Please try again in a few seconds.")
                if s.status_code != 200:
                    raise EntrezError(502, f"NCBI returned HTTP {s.status_code}. Please try again later.")
                data = s.json().get("result", {})
                for uid in ids:
                    rec = data.get(uid)
                    if isinstance(rec, dict) and not rec.get("error") and (item := _summary(db, rec)):
                        results.append(item)
    except httpx.TimeoutException as exc:
        raise EntrezError(504, "NCBI did not answer in time. Please try again.") from exc
    except httpx.HTTPError as exc:
        raise EntrezError(502, "NCBI could not be reached. Please try again later.") from exc
    except (ValueError, AttributeError, TypeError) as exc:
        raise EntrezError(502, "NCBI returned an unreadable answer.") from exc
    return {"db": db, "count": count, "start": start, "translation": translation, "results": results}
