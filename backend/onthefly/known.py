"""Known associations for co-occurrence links: which pairs of terms are already in curated/experimental databases.

  - gene–gene: STRING interactions (https://string-db.org/api/json/network, one call for all genes);
  - gene–disease and gene–tissue: JensenLab DISEASES and TISSUES, "Knowledge" (curated) and "Experiments"
    channels (https://api.jensenlab.org/{Channel}?type1&id1&type2&format=json, one call per entity);
  - chemical–gene and chemical–disease: JensenLab "Knowledge" (drug targets and indications).

Text-mining channels are deliberately not used: they come from the literature, which is what is being compared.
Results are cached in memory; the number of calls per request is capped.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections import OrderedDict

import httpx

from .config import USER_AGENT

TIMEOUT = httpx.Timeout(40.0, connect=10.0)
MAX_JENSEN_CALLS = 80
MAX_STRING_IDS = 2000
CONCURRENCY = 6
CACHE_SIZE = 4000
CACHE_TTL_S = 24 * 3600

_cache: OrderedDict[tuple, tuple[float, object]] = OrderedDict()


def _cache_get(key: tuple):
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < CACHE_TTL_S:
        _cache.move_to_end(key)
        return hit[1]
    return None


def _cache_put(key: tuple, value: object) -> None:
    _cache[key] = (time.monotonic(), value)
    _cache.move_to_end(key)
    while len(_cache) > CACHE_SIZE:
        _cache.popitem(last=False)


def _kind(t: int) -> str:
    if t > 0:
        return "gene"
    return {-1: "chemical", -26: "disease", -25: "tissue"}.get(t, "other")


async def _string_network(client: httpx.AsyncClient, base: str, taxid: int, ids: list[str]) -> dict[frozenset, float]:
    key = ("string", taxid, tuple(sorted(ids)))
    cached = _cache_get(key)
    if cached is not None:
        return cached  # type: ignore[return-value]
    form = {
        "identifiers": "\r".join(f"{taxid}.{i}" for i in ids),
        "species": str(taxid),
        "caller_identity": USER_AGENT,
        "required_score": "400",
    }
    r = await client.post(f"{base}/api/json/network", data=form)
    out: dict[frozenset, float] = {}
    if r.status_code == 200:
        for row in r.json():
            a = str(row.get("stringId_A", "")).split(".", 1)[-1]
            b = str(row.get("stringId_B", "")).split(".", 1)[-1]
            if a and b:
                out[frozenset((a, b))] = max(out.get(frozenset((a, b)), 0.0), float(row.get("score") or 0))
    elif r.status_code != 404:  # 404: none of the ids is known to STRING
        raise httpx.HTTPStatusError("STRING error", request=r.request, response=r)
    _cache_put(key, out)
    return out


async def _jensen(client: httpx.AsyncClient, base: str, channel: str, type1: int, id1: str, type2: int) -> dict:
    key = ("jensen", channel, type1, id1, type2)
    cached = _cache_get(key)
    if cached is not None:
        return cached  # type: ignore[return-value]
    r = await client.get(
        f"{base}/{channel}", params={"type1": type1, "id1": id1, "type2": type2, "limit": 100000, "format": "json"}
    )
    # Errors (rate limits, outages) are raised, never cached: the pair then stays "not checked".
    r.raise_for_status()
    out: dict = {}
    # Some responses hold raw control characters inside strings (e.g. TISSUES/UniGene), so parse leniently.
    data = json.loads(r.text, strict=False)
    if isinstance(data, list) and data and isinstance(data[0], dict):
        out = data[0]
    _cache_put(key, out)
    return out


async def check_known(pairs: list[dict], taxid: int, string_url: str, jensen_url: str) -> dict:
    """For each pair {a: {type, id}, b: {type, id}}: {"checked", "known", "sources": [...]}, in input order."""
    results: list[dict] = [{"checked": False, "known": False, "sources": []} for _ in pairs]
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    notes: list[str] = []
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:
        # ---- gene–gene: STRING, one call
        gene_pairs = [(i, p) for i, p in enumerate(pairs) if p["a"]["type"] > 0 and p["b"]["type"] > 0]
        genes = sorted({p[s]["id"] for _, p in gene_pairs for s in ("a", "b")})[:MAX_STRING_IDS]
        if gene_pairs:
            try:
                net = await _string_network(client, string_url, taxid, genes) if len(genes) >= 2 else {}
                for i, p in gene_pairs:
                    results[i]["checked"] = True
                    score = net.get(frozenset((p["a"]["id"], p["b"]["id"])))
                    if score:
                        results[i]["known"] = True
                        results[i]["sources"].append(
                            {"db": "STRING", "channel": "interaction", "score": score, "url": f"https://string-db.org/network/{taxid}.{p['a']['id']}"}
                        )
            except (httpx.HTTPError, ValueError):
                notes.append("STRING could not be reached; gene–gene links were not checked.")
                for i, _ in gene_pairs:
                    results[i]["checked"] = False

        # ---- JensenLab: gene–disease, gene–tissue, chemical–gene, chemical–disease
        plans: dict[tuple, list[tuple[int, str]]] = {}  # (channel, type1, id1, type2) -> [(pair index, id2)]
        for i, p in enumerate(pairs):
            a, b = p["a"], p["b"]
            ka, kb = _kind(a["type"]), _kind(b["type"])
            kinds = {ka, kb}
            if kinds in ({"gene", "disease"}, {"gene", "tissue"}):
                gene, other = (a, b) if ka == "gene" else (b, a)
                for channel in ("Knowledge", "Experiments"):
                    plans.setdefault((channel, gene["type"], gene["id"], other["type"]), []).append((i, other["id"]))
            elif kinds in ({"chemical", "gene"}, {"chemical", "disease"}):
                chem, other = (a, b) if ka == "chemical" else (b, a)
                plans.setdefault(("Knowledge", -1, chem["id"], other["type"]), []).append((i, other["id"]))
        keys = list(plans)
        if len(keys) > MAX_JENSEN_CALLS:
            notes.append(f"Only the first {MAX_JENSEN_CALLS} database look-ups were made; some links were not checked.")
            keys = keys[:MAX_JENSEN_CALLS]
        sem = asyncio.Semaphore(CONCURRENCY)

        async def run(key: tuple) -> tuple[tuple, dict | None]:
            async with sem:
                try:
                    return key, await _jensen(client, jensen_url, *key)
                except (httpx.HTTPError, ValueError):
                    return key, None

        failed = False
        # A pair is "checked" (and, without a hit, "not in the databases") only when every look-up it needs was
        # made and answered: one failed or skipped channel leaves it unchecked unless another one found it.
        incomplete: set[int] = {i for key in plans if key not in keys for i, _ in plans[key]}
        jensen_pairs: set[int] = {i for key in keys for i, _ in plans[key]}
        for key, found in await asyncio.gather(*(run(k) for k in keys)):
            channel, type1, _id1, type2 = key
            db = "DISEASES" if (type2 == -26 and type1 > 0) else "TISSUES" if type2 == -25 else "JensenLab Knowledge"
            for i, id2 in plans[key]:
                if found is None:
                    failed = True
                    incomplete.add(i)
                    continue
                row = found.get(id2)
                if isinstance(row, dict):
                    results[i]["known"] = True
                    results[i]["sources"].append(
                        {
                            "db": db,
                            "channel": channel,
                            "score": row.get("score"),
                            "evidence": row.get("evidence") or row.get("source"),
                            "source": row.get("source"),
                            "url": row.get("url"),
                        }
                    )
        for i in jensen_pairs:
            results[i]["checked"] = results[i]["known"] or i not in incomplete
        if failed:
            notes.append("The JensenLab databases could not be reached for some links; they were not checked.")
    return {"results": results, "notes": notes}
