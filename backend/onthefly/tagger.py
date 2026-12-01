"""Named-entity recognition with the JensenLab tagger (POST {TAGGER_URL}/GetHTML).

The tagger returns the submitted (HTML-escaped) text with every match wrapped in
<span class="reflect_match" ... showReflectPopup('<key>','<surface>')>surface</span>, followed by
<div class="reflect_entities"> listing <span name="<key>">type.id;type.id</span> per key. Stripping the
spans and unescaping gives back the input exactly, so the offsets of the matches are exact.
"""

from __future__ import annotations

import asyncio
import bisect
import difflib
import hashlib
import html
import logging
import re
from collections import OrderedDict
from dataclasses import dataclass, field

import httpx

from .config import CATEGORY_CODES, USER_AGENT

log = logging.getLogger(__name__)

CHUNK_CHARS = 30_000
CONCURRENCY = 4
RETRIES = 3
CACHE_ENTRIES = 512
TIMEOUT = httpx.Timeout(90.0, connect=15.0)

_ENTITIES_DIV = '<div class="reflect_entities"'
_MATCH_RE = re.compile(r'<span class="reflect_match"(.*?)>([^<>]*)</span>', re.S)
_KEY_RE = re.compile(r"(?:showReflectPopup|startReflectPopupTimer)\('([^']*)'")
_ENTITY_RE = re.compile(r'<span name="([^"]+)">([^<]*)</span>')
_TAG_RE = re.compile(r"<[^>]*>")


class TaggerError(Exception):
    """The tagger could not be used (HTTP 502)."""


@dataclass
class ChunkResult:
    """Matches in code-point offsets relative to the chunk, and candidates per key."""

    matches: list[tuple[int, int, str]] = field(default_factory=list)
    entities: dict[str, list[tuple[int, str]]] = field(default_factory=dict)
    dropped: int = 0  # matches that could not be placed exactly (see _align)


# ---------------------------------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------------------------------


def parse_entity(ref: str) -> tuple[int, str] | None:
    """'9606.ENSP00000269305' -> (9606, 'ENSP00000269305'); split at the first '.'."""
    type_part, dot, ident = ref.strip().partition(".")
    if not dot or not ident:
        return None
    try:
        return int(type_part), ident
    except ValueError:
        return None


def parse_gethtml(body: str, text: str) -> ChunkResult:
    """Parse a GetHTML response for `text` (the unescaped input)."""
    cut = body.find(_ENTITIES_DIV)
    document = body if cut < 0 else body[:cut]

    # Rebuild the text, recording where each match lands (code-point offsets).
    pieces: list[str] = []
    length = 0
    raw_matches: list[tuple[int, int, str, str]] = []
    pos = 0
    for m in _MATCH_RE.finditer(document):
        plain = html.unescape(_TAG_RE.sub("", document[pos : m.start()]))
        pieces.append(plain)
        length += len(plain)
        surface = html.unescape(m.group(2))
        key_match = _KEY_RE.search(m.group(1))
        if key_match and surface:
            raw_matches.append((length, length + len(surface), key_match.group(1), surface))
        pieces.append(surface)
        length += len(surface)
        pos = m.end()
    pieces.append(html.unescape(_TAG_RE.sub("", document[pos:])))
    rebuilt = "".join(pieces)

    entities: dict[str, list[tuple[int, str]]] = {}
    if cut >= 0:
        end = body.find("</div>", cut)
        block = body[cut : end if end >= 0 else len(body)]
        for key, refs in _ENTITY_RE.findall(block):
            candidates = [p for r in html.unescape(refs).split(";") if (p := parse_entity(r))]
            if candidates:
                entities[html.unescape(key)] = candidates
    elif rebuilt != text:
        raise TaggerError("The tagger returned an unexpected response.")

    result = ChunkResult(entities=entities)
    if rebuilt == text:
        result.matches = [(s, e, k) for s, e, k, _ in raw_matches]
    else:
        result.matches, result.dropped = _align(rebuilt, text, raw_matches)
    return result


def _align(
    rebuilt: str, text: str, raw: list[tuple[int, int, str, str]]
) -> tuple[list[tuple[int, int, str]], int]:
    """Map matches from the rebuilt text onto the input when the two differ (defensive; not seen in
    practice). A match is kept only if it lies in an identical stretch and its text is unchanged."""
    blocks = difflib.SequenceMatcher(None, rebuilt, text, autojunk=False).get_matching_blocks()
    starts = [b.a for b in blocks]
    kept: list[tuple[int, int, str]] = []
    dropped = 0
    for s, e, key, surface in raw:
        i = bisect.bisect_right(starts, s) - 1
        if i >= 0:
            a, b, size = blocks[i]
            if e <= a + size:
                ns, ne = b + (s - a), b + (e - a)
                if text[ns:ne] == surface:
                    kept.append((ns, ne, key))
                    continue
        dropped += 1
    return kept, dropped


def split_chunks(text: str, limit: int = CHUNK_CHARS) -> list[tuple[int, str]]:
    """Split a long page at whitespace into pieces of at most `limit` characters -> [(offset, piece)]."""
    chunks: list[tuple[int, str]] = []
    start = 0
    while len(text) - start > limit:
        window_end = start + limit
        cut = -1
        for sep in ("\n", " ", "\t"):
            cut = text.rfind(sep, start + limit // 2, window_end)
            if cut >= 0:
                break
        end = cut + 1 if cut >= 0 else window_end
        chunks.append((start, text[start:end]))
        start = end
    chunks.append((start, text[start:]))
    return chunks


def utf16_converter(text: str):
    """Function mapping code-point offsets in `text` to UTF-16 code-unit offsets (JavaScript indices)."""
    astral = [i for i, ch in enumerate(text) if ord(ch) > 0xFFFF] if not text.isascii() else []
    if not astral:
        return lambda cp: cp
    return lambda cp: cp + bisect.bisect_left(astral, cp)


def entity_types_for(taxid: int, categories: list[str]) -> list[int]:
    """Tagger type codes for the requested categories, in category order."""
    codes: list[int] = []
    for key in CATEGORY_CODES:
        if key in categories:
            code = CATEGORY_CODES[key]
            codes.append(taxid if code is None else code)
    return codes


# ---------------------------------------------------------------------------------------------------
# Client
# ---------------------------------------------------------------------------------------------------


class TaggerClient:
    def __init__(
        self,
        base_url: str,
        *,
        concurrency: int = CONCURRENCY,
        chunk_chars: int = CHUNK_CHARS,
        retries: int = RETRIES,
        backoff_s: float = 1.0,
        cache_entries: int = CACHE_ENTRIES,
    ):
        self.url = base_url.rstrip("/") + "/GetHTML"
        self.concurrency = concurrency
        self.chunk_chars = chunk_chars
        self.retries = retries
        self.backoff_s = backoff_s
        self.cache_entries = cache_entries
        self._cache: OrderedDict[tuple[str, str], ChunkResult] = OrderedDict()

    def _cache_get(self, key: tuple[str, str]) -> ChunkResult | None:
        hit = self._cache.get(key)
        if hit is not None:
            self._cache.move_to_end(key)
        return hit

    def _cache_put(self, key: tuple[str, str], value: ChunkResult) -> None:
        self._cache[key] = value
        self._cache.move_to_end(key)
        while len(self._cache) > self.cache_entries:
            self._cache.popitem(last=False)

    async def tag_text(self, client: httpx.AsyncClient, text: str, entity_types: str) -> ChunkResult:
        """Tag one chunk (with retries for transient failures and a small cache)."""
        cache_key = (entity_types, hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest())
        if (hit := self._cache_get(cache_key)) is not None:
            return hit
        data = {"document": html.escape(text, quote=False), "entity_types": entity_types, "auto_detect": "0"}
        last_error = "no response"
        for attempt in range(self.retries):
            if attempt:
                await asyncio.sleep(self.backoff_s * 2 ** (attempt - 1))
            try:
                response = await client.post(self.url, data=data)
            except httpx.TimeoutException:
                last_error = "the tagger did not answer in time"
                continue
            except httpx.TransportError as exc:
                last_error = f"the tagger could not be reached ({exc.__class__.__name__})"
                continue
            if response.status_code in (429, 500, 502, 503, 504):
                last_error = f"the tagger returned HTTP {response.status_code}"
                continue
            if response.status_code != 200:
                raise TaggerError(f"the tagger returned HTTP {response.status_code}")
            result = parse_gethtml(response.text, text)
            self._cache_put(cache_key, result)
            return result
        raise TaggerError(last_error)

    async def annotate(self, taxid: int, categories: list[str], pages: list[str]) -> dict:
        """Annotate pages; returns an AnnotateResponse dict (frontend/src/types.ts)."""
        codes = entity_types_for(taxid, categories)
        out_pages: list[dict] = [{"matches": []} for _ in pages]
        entities: dict[str, list[dict]] = {}
        warnings: list[str] = []
        if not codes:
            return {"pages": out_pages, "entities": entities, "warnings": warnings}
        allowed = set(codes)
        entity_types = " ".join(str(c) for c in codes)

        # One job per chunk of every non-empty page.
        jobs: list[tuple[int, int, str]] = []
        for page_index, page in enumerate(pages):
            if page.strip():
                for offset, piece in split_chunks(page, self.chunk_chars):
                    if piece.strip():
                        jobs.append((page_index, offset, piece))
        if not jobs:
            return {"pages": out_pages, "entities": entities, "warnings": warnings}

        semaphore = asyncio.Semaphore(self.concurrency)
        headers = {"User-Agent": USER_AGENT, "Accept": "text/html"}

        async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:

            async def run(job: tuple[int, int, str]) -> ChunkResult | TaggerError:
                async with semaphore:
                    try:
                        return await self.tag_text(client, job[2], entity_types)
                    except TaggerError as exc:
                        return exc

            results = await asyncio.gather(*(run(job) for job in jobs))

        failed_pages: dict[int, str] = {}
        page_matches: dict[int, list[tuple[int, int, str]]] = {}
        dropped = 0
        for (page_index, offset, _piece), result in zip(jobs, results):
            if isinstance(result, TaggerError):
                failed_pages.setdefault(page_index, str(result))
                continue
            dropped += result.dropped
            for key, candidates in result.entities.items():
                kept = [c for c in candidates if c[0] in allowed]
                if not kept:
                    continue
                current = entities.setdefault(key, [])
                for type_, ident in kept:
                    ref = {"type": type_, "id": ident}
                    if ref not in current:
                        current.append(ref)
            page_matches.setdefault(page_index, []).extend((s + offset, e + offset, k) for s, e, k in result.matches)

        pages_with_text = {job[0] for job in jobs}
        if failed_pages and len(failed_pages) == len(pages_with_text):
            reason = next(iter(failed_pages.values()))
            raise TaggerError(f"The JensenLab tagger failed: {reason}. Please try again later.")

        used_keys: set[str] = set()
        for page_index, matches in page_matches.items():
            if page_index in failed_pages:
                continue  # a partly annotated page would be misleading
            to_utf16 = utf16_converter(pages[page_index])
            items = []
            for s, e, key in sorted(set(matches)):
                if key in entities:
                    items.append({"start": to_utf16(s), "end": to_utf16(e), "key": key})
                    used_keys.add(key)
            out_pages[page_index]["matches"] = items

        for page_index in sorted(failed_pages):
            warnings.append(f"Page {page_index + 1} could not be annotated: {failed_pages[page_index]}.")
        if dropped:
            warnings.append(f"{dropped} match(es) were left out because their position could not be determined exactly.")
            log.warning("tagger: dropped %d unalignable matches", dropped)

        entities = {k: v for k, v in entities.items() if k in used_keys}
        return {"pages": out_pages, "entities": entities, "warnings": warnings}
