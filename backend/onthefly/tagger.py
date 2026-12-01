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
import random
import re
import weakref
from collections import OrderedDict
from dataclasses import dataclass, field

import httpx

from .config import CATEGORY_CODES, USER_AGENT

log = logging.getLogger(__name__)

CHUNK_CHARS = 30_000
# Requests in flight to the tagger from this whole process (all users together): the tagger sits
# behind Cloudflare, which answers 403/429 to clients that send too many requests at once.
CONCURRENCY = 3
ATTEMPTS = 4
RETRY_STATUSES = {403, 408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524}
RATE_LIMIT_STATUSES = {403, 429}
# One annotation request gives up after this long and returns what it has, with warnings.
DEADLINE_S = 150.0
CACHE_ENTRIES = 512
TIMEOUT = httpx.Timeout(90.0, connect=15.0)
# Joins short pages packed into one request. The tagger does not match names across it (a lone "."
# between blank lines); matches that touch it anyway are dropped.
PAGE_SEPARATOR = "\n\n.\n\n"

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


def _cut_point(text: str, lo: int, hi: int) -> int:
    """End (exclusive) of a piece of text[..hi] cut at the best boundary in [lo, hi), or hi.

    Preference: blank line, sentence end, line end, space, tab; a multi-word name is less likely to
    straddle the earlier ones.
    """
    i = text.rfind("\n\n", lo, hi - 1)
    if i >= 0:
        return i + 2
    best = max(text.rfind(p, lo, hi - 1) for p in (". ", ".\n", "? ", "! ", "?\n", "!\n"))
    if best >= 0:
        return best + 2
    for sep in ("\n", " ", "\t"):
        i = text.rfind(sep, lo, hi)
        if i >= 0:
            return i + 1
    return hi


def split_chunks(text: str, limit: int = CHUNK_CHARS) -> list[tuple[int, str]]:
    """Split a long page into pieces of at most `limit` characters -> [(offset, piece)]."""
    chunks: list[tuple[int, str]] = []
    start = 0
    while len(text) - start > limit:
        end = _cut_point(text, start + limit // 2, start + limit)
        chunks.append((start, text[start:end]))
        start = end
    chunks.append((start, text[start:]))
    return chunks


@dataclass
class Segment:
    """A piece of one page inside a request: page[page_offset:page_offset+length] == chunk[offset:offset+length]."""

    page: int
    page_offset: int
    offset: int
    length: int


@dataclass
class Chunk:
    text: str
    segments: list[Segment]


def pack_chunks(pages: list[str], limit: int = CHUNK_CHARS, separator: str = PAGE_SEPARATOR) -> list[Chunk]:
    """Pieces of pages (long pages split, empty ones skipped), consecutive short ones packed together
    into requests of at most `limit` characters, joined by `separator`."""
    chunks: list[Chunk] = []
    parts: list[str] = []
    segments: list[Segment] = []
    length = 0

    def flush() -> None:
        nonlocal parts, segments, length
        if parts:
            chunks.append(Chunk("".join(parts), segments))
        parts, segments, length = [], [], 0

    for page_index, page in enumerate(pages):
        if not page.strip():
            continue
        for page_offset, piece in split_chunks(page, limit):
            if not piece.strip():
                continue
            if parts and length + len(separator) + len(piece) > limit:
                flush()
            if parts:
                parts.append(separator)
                length += len(separator)
            segments.append(Segment(page_index, page_offset, length, len(piece)))
            parts.append(piece)
            length += len(piece)
    flush()
    return chunks


def locate(chunk: Chunk, start: int, end: int) -> tuple[int, int, int] | None:
    """(page, start, end) of a chunk match, or None when it touches a separator (spans two pages)."""
    i = bisect.bisect_right([s.offset for s in chunk.segments], start) - 1
    if i < 0:
        return None
    seg = chunk.segments[i]
    if end > seg.offset + seg.length:
        return None
    return seg.page, seg.page_offset + start - seg.offset, seg.page_offset + end - seg.offset


_SURROGATE_RE = re.compile("[\ud800-\udfff]")


def sanitize(text: str) -> str:
    """Make text safe to send without changing its length: lone UTF-16 surrogates (possible in JSON)
    become U+FFFD and NUL becomes a space. Both count as one code point and one UTF-16 unit."""
    if "\x00" in text:
        text = text.replace("\x00", " ")
    if not text.isascii():
        text = _SURROGATE_RE.sub("\ufffd", text)
    return text


def _page_list(pages: list[int]) -> str:
    """[1, 2, 3, 7] (0-based) -> 'Pages 2-4, 8'; [4] -> 'Page 5'."""
    ranges: list[str] = []
    i = 0
    while i < len(pages):
        j = i
        while j + 1 < len(pages) and pages[j + 1] == pages[j] + 1:
            j += 1
        ranges.append(f"{pages[i] + 1}" if i == j else f"{pages[i] + 1}-{pages[j] + 1}")
        i = j + 1
    return ("Page " if len(pages) == 1 else "Pages ") + ", ".join(ranges)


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


_SHARED_LIMITS: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, dict[int, asyncio.Semaphore]]" = (
    weakref.WeakKeyDictionary()
)


def shared_limit(size: int) -> asyncio.Semaphore:
    """A semaphore shared by every request of this process (one per event loop, i.e. one in production)."""
    loop = asyncio.get_running_loop()
    per_loop = _SHARED_LIMITS.setdefault(loop, {})
    if size not in per_loop:
        per_loop[size] = asyncio.Semaphore(size)
    return per_loop[size]


def _retry_after(response: httpx.Response) -> float | None:
    value = response.headers.get("retry-after", "").strip()
    return min(float(value), 30.0) if value.isdigit() else None


class TaggerClient:
    def __init__(
        self,
        base_url: str,
        *,
        concurrency: int = CONCURRENCY,
        chunk_chars: int = CHUNK_CHARS,
        attempts: int = ATTEMPTS,
        backoff_s: float = 1.0,
        deadline_s: float = DEADLINE_S,
        cache_entries: int = CACHE_ENTRIES,
    ):
        self.url = base_url.rstrip("/") + "/GetHTML"
        self.concurrency = concurrency
        self.chunk_chars = chunk_chars
        self.attempts = attempts
        self.backoff_s = backoff_s
        self.deadline_s = deadline_s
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

    def _delay(self, attempt: int, status: int | None, response: httpx.Response | None) -> float:
        """Jittered exponential backoff before attempt `attempt` (1-based retries); longer when rate-limited."""
        if response is not None and (after := _retry_after(response)) is not None:
            return after + random.uniform(0, self.backoff_s)
        base = self.backoff_s * (5 if status in RATE_LIMIT_STATUSES else 1)
        return base * 2 ** (attempt - 1) + random.uniform(0, base)

    async def tag_text(
        self, client: httpx.AsyncClient, text: str, entity_types: str, deadline: float | None = None
    ) -> ChunkResult:
        """Tag one chunk (with retries for transient failures and a small cache).

        Gives up with TaggerError once the next attempt could not start before `deadline` (loop time).
        """
        loop = asyncio.get_running_loop()
        text = sanitize(text)
        cache_key = (entity_types, hashlib.sha256(text.encode("utf-8")).hexdigest())
        if (hit := self._cache_get(cache_key)) is not None:
            return hit
        data = {"document": html.escape(text, quote=False), "entity_types": entity_types, "auto_detect": "0"}
        last_error = "no response"
        status: int | None = None
        response: httpx.Response | None = None
        for attempt in range(self.attempts):
            if attempt:
                delay = self._delay(attempt, status, response)
                if deadline is not None and loop.time() + delay >= deadline:
                    break
                await asyncio.sleep(delay)
            status, response = None, None
            try:
                response = await client.post(self.url, data=data)
            except httpx.TimeoutException:
                last_error = "the tagger did not answer in time"
                continue
            except httpx.TransportError as exc:
                last_error = f"the tagger could not be reached ({exc.__class__.__name__})"
                continue
            status = response.status_code
            if status in RETRY_STATUSES:
                last_error = f"the tagger returned HTTP {status}"
                if status in RATE_LIMIT_STATUSES:
                    log.warning("tagger: HTTP %d (rate limited?), attempt %d", status, attempt + 1)
                continue
            if status != 200:
                raise TaggerError(f"the tagger returned HTTP {status}")
            # Parsing (and, rarely, re-aligning) a 30,000-character page is CPU work: keep it off the loop.
            result = await asyncio.to_thread(parse_gethtml, response.text, text)
            self._cache_put(cache_key, result)
            return result
        raise TaggerError(last_error)

    async def annotate(self, taxid: int, categories: list[str], pages: list[str], page_offset: int = 0) -> dict:
        """Annotate pages; returns an AnnotateResponse dict (frontend/src/types.ts).

        Short pages are packed into shared requests; at most `concurrency` requests run at a time in the
        whole process. After `deadline_s` seconds the pages done so far are returned with warnings.
        `page_offset`: index of pages[0] in the whole document (long documents come in several requests);
        only used to number pages in warnings.
        """
        codes = entity_types_for(taxid, categories)
        out_pages: list[dict] = [{"matches": []} for _ in pages]
        entities: dict[str, list[dict]] = {}
        warnings: list[str] = []
        if not codes:
            return {"pages": out_pages, "entities": entities, "warnings": warnings}
        allowed = set(codes)
        entity_types = " ".join(str(c) for c in codes)

        chunks = pack_chunks([sanitize(p) for p in pages], self.chunk_chars)
        if not chunks:
            return {"pages": out_pages, "entities": entities, "warnings": warnings}

        loop = asyncio.get_running_loop()
        deadline = loop.time() + self.deadline_s
        limit = shared_limit(self.concurrency)
        headers = {"User-Agent": USER_AGENT, "Accept": "text/html"}
        results: list[ChunkResult | TaggerError | None] = [None] * len(chunks)

        async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:

            async def run(index: int) -> None:
                async with limit:
                    if loop.time() >= deadline:
                        results[index] = TaggerError("the tagger is busy and did not get to it in time")
                        return
                    try:
                        results[index] = await self.tag_text(client, chunks[index].text, entity_types, deadline)
                    except TaggerError as exc:
                        results[index] = exc

            tasks = [asyncio.create_task(run(i)) for i in range(len(chunks))]
            _done, pending = await asyncio.wait(tasks, timeout=self.deadline_s)
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
                log.warning("tagger: deadline reached with %d of %d requests unfinished", len(pending), len(chunks))

        failed_pages: dict[int, str] = {}
        page_matches: dict[int, list[tuple[int, int, str]]] = {}
        dropped = 0
        for chunk, result in zip(chunks, results):
            if not isinstance(result, ChunkResult):
                reason = str(result) if result is not None else "the tagger did not finish in time"
                for seg in chunk.segments:
                    failed_pages.setdefault(seg.page, reason)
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
            for s, e, key in result.matches:
                placed = locate(chunk, s, e)
                if placed is not None:  # None: a match across the separator of two packed pages
                    page_matches.setdefault(placed[0], []).append(placed[1:] + (key,))

        pages_with_text = {seg.page for chunk in chunks for seg in chunk.segments}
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

        by_reason: dict[str, list[int]] = {}
        for page_index in sorted(failed_pages):
            by_reason.setdefault(failed_pages[page_index], []).append(page_index)
        for reason, failed in by_reason.items():
            warnings.append(f"{_page_list([p + page_offset for p in failed])} could not be annotated: {reason}.")
        if dropped:
            warnings.append(f"{dropped} match(es) were left out because their position could not be determined exactly.")
            log.warning("tagger: dropped %d unalignable matches", dropped)

        entities = {k: v for k, v in entities.items() if k in used_keys}
        return {"pages": out_pages, "entities": entities, "warnings": warnings}
