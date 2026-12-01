"""Gene/protein names and one-line descriptions from STRING's get_string_ids API (best effort).

Ids that cannot be resolved (unknown to STRING, malformed, or STRING unreachable or too slow) are left
out of the result.
"""

from __future__ import annotations

import asyncio
import logging
import re
import weakref
from collections import OrderedDict

import httpx

from .config import USER_AGENT

log = logging.getLogger(__name__)

BATCH_SIZE = 500
# STRING requests in flight from this whole process (all users together).
CONCURRENCY = 3
# One /api/resolve request returns what it has after this long.
DEADLINE_S = 60.0
CACHE_SIZE = 50_000
ANNOTATION_MAX = 300
TIMEOUT = httpx.Timeout(45.0, connect=15.0)

# Tagger protein identifiers (ENSP00000269305, YAL001C.1, FBpp0070000, AT1G01010.1, ...).
ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")

_SHARED_LIMITS: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = weakref.WeakKeyDictionary()


def _shared_limit() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    if loop not in _SHARED_LIMITS:
        _SHARED_LIMITS[loop] = asyncio.Semaphore(CONCURRENCY)
    return _SHARED_LIMITS[loop]


def shorten_annotation(text: str, limit: int = ANNOTATION_MAX) -> str:
    """Collapse whitespace, drop STRING's 'annotation not available' and cut long descriptions at a word."""
    text = " ".join((text or "").split())
    if text.lower() == "annotation not available":
        return ""
    if len(text) <= limit:
        return text
    cut = text.rfind(" ", 0, limit - 1)
    if cut < limit // 2:
        cut = limit - 1
    return text[:cut].rstrip(" ,;") + "…"


class StringResolver:
    def __init__(self, base_url: str, batch_size: int = BATCH_SIZE, deadline_s: float = DEADLINE_S):
        self.endpoint = base_url.rstrip("/") + "/api/json/get_string_ids"
        self.batch_size = batch_size
        self.deadline_s = deadline_s
        # (taxid, id) -> ProteinInfo dict, or None when STRING does not know the id.
        self.cache: OrderedDict[tuple[int, str], dict | None] = OrderedDict()

    def _store(self, key: tuple[int, str], info: dict | None) -> None:
        self.cache[key] = info
        self.cache.move_to_end(key)
        if len(self.cache) > CACHE_SIZE:
            self.cache.popitem(last=False)

    async def _lookup_batch(self, client: httpx.AsyncClient, taxid: int, ids: list[str]) -> None:
        form = {
            "identifiers": "\r".join(f"{taxid}.{i}" for i in ids),
            "species": str(taxid),
            "limit": "1",
            "caller_identity": "onthefly",
        }
        try:
            reply = await client.post(self.endpoint, data=form)
            reply.raise_for_status()
            rows = reply.json()
        except (httpx.HTTPError, ValueError) as exc:
            # Not cached, so a later request can try again.
            log.warning("STRING lookup of %d ids failed: %s", len(ids), exc)
            return
        found: dict[str, dict] = {}
        for row in rows if isinstance(rows, list) else []:
            try:
                ident = ids[int(row["queryIndex"])]
            except (KeyError, ValueError, TypeError, IndexError):
                continue
            found.setdefault(
                ident,
                {
                    "id": ident,
                    "name": str(row.get("preferredName") or ""),
                    "annotation": shorten_annotation(str(row.get("annotation") or "")),
                },
            )
        for ident in ids:
            self._store((taxid, ident), found.get(ident))

    async def resolve(self, taxid: int, ids: list[str]) -> dict[str, dict]:
        """Map each requested id STRING knows to {"id", "name", "annotation"}; malformed ids are skipped."""
        wanted = list(dict.fromkeys(i.strip() for i in ids if isinstance(i, str) and ID_RE.match(i.strip())))
        todo = [i for i in wanted if (taxid, i) not in self.cache]
        if todo:
            limit = _shared_limit()
            headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
            async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:

                async def one(batch: list[str]) -> None:
                    async with limit:
                        await self._lookup_batch(client, taxid, batch)

                batches = [todo[i : i + self.batch_size] for i in range(0, len(todo), self.batch_size)]
                tasks = [asyncio.create_task(one(b)) for b in batches]
                _done, pending = await asyncio.wait(tasks, timeout=self.deadline_s)
                for task in pending:
                    task.cancel()
                if pending:
                    await asyncio.gather(*pending, return_exceptions=True)
                    log.warning("STRING: deadline reached with %d of %d batches unfinished", len(pending), len(tasks))
        result: dict[str, dict] = {}
        for ident in wanted:
            info = self.cache.get((taxid, ident))
            if info is not None:
                result[ident] = info
        return result
