"""Gene/protein names and one-line descriptions from STRING's get_string_ids API (best effort).

Ids that cannot be resolved (unknown to STRING, or STRING unreachable) are left out of the result.
"""

from __future__ import annotations

import asyncio
import logging
from collections import OrderedDict

import httpx

from .config import USER_AGENT

log = logging.getLogger(__name__)

BATCH_SIZE = 500
PARALLEL_BATCHES = 3
CACHE_SIZE = 50_000
ANNOTATION_MAX = 300
TIMEOUT = httpx.Timeout(60.0, connect=15.0)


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
    def __init__(self, base_url: str, batch_size: int = BATCH_SIZE):
        self.endpoint = base_url.rstrip("/") + "/api/json/get_string_ids"
        self.batch_size = batch_size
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
        """Map each requested id STRING knows to {"id", "name", "annotation"}."""
        wanted = list(dict.fromkeys(i.strip() for i in ids if i and i.strip()))
        todo = [i for i in wanted if (taxid, i) not in self.cache]
        if todo:
            limiter = asyncio.Semaphore(PARALLEL_BATCHES)
            headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
            async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:

                async def one(batch: list[str]) -> None:
                    async with limiter:
                        await self._lookup_batch(client, taxid, batch)

                batches = [todo[i : i + self.batch_size] for i in range(0, len(todo), self.batch_size)]
                await asyncio.gather(*(one(b) for b in batches))
        result: dict[str, dict] = {}
        for ident in wanted:
            info = self.cache.get((taxid, ident))
            if info is not None:
                result[ident] = info
        return result
