"""Gene identifier mapping and orthologs with g:Profiler (https://biit.cs.ut.ee/gprofiler/).

  - g:Convert (POST /api/convert/convert/): Ensembl protein ids (as tagged) → Entrez Gene ids, UniProt
    Swiss-Prot accessions, HGNC ids, gene symbols.
  - g:Orth (POST /api/orth/orth/): orthologous genes in another organism (Ensembl gene id and symbol).
  - Organisms are looked up by NCBI taxonomy id (GET /api/util/organisms_list/, cached).
"""

from __future__ import annotations

import re
import time

import httpx

from .config import USER_AGENT

TIMEOUT = httpx.Timeout(60.0, connect=15.0)
MAX_IDS = 5000
TARGETS = {
    "entrez": "ENTREZGENE_ACC",
    "uniprot": "UNIPROTSWISSPROT_ACC",
    "hgnc": "HGNC_ACC",
    "symbol": "ENTREZGENE",
}

# Taxonomy ids that STRING/the tagger use for an organism that g:Profiler lists under another (strain) id.
TAXID_ALIASES = {4932: 559292}  # Saccharomyces cerevisiae -> S288C

_organisms: tuple[float, dict[int, str]] | None = None


class GeneMapError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


async def _organism_ids(client: httpx.AsyncClient, base: str) -> dict[int, str]:
    global _organisms
    if _organisms and time.monotonic() - _organisms[0] < 24 * 3600:
        return _organisms[1]
    r = await client.get(f"{base}/api/util/organisms_list/")
    r.raise_for_status()
    table = {}
    for row in r.json():
        try:
            table.setdefault(int(row["taxonomy_id"]), str(row["id"]))  # the first (reference) entry per taxon
        except (KeyError, TypeError, ValueError):
            continue
    _organisms = (time.monotonic(), table)
    return table


def _first_hits(rows: list[dict]) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for row in rows:
        converted = row.get("converted")
        if not converted or converted == "None":
            continue
        out.setdefault(str(row.get("incoming")), []).append(row)
    return out


async def map_genes(base: str, taxid: int, ids: list[str], ortholog_taxid: int | None) -> dict:
    """{"organism", "genes": {ensp: {"entrez": [...], "uniprot": [...], "hgnc": [...], "symbol": str, "description": str,
    "orthologs": [{"gene", "symbol"}]}}, "ortholog_organism"}"""
    # Ids are STRING/tagger ids without the taxid; only a leading "<taxid>." is removed, since ids of some
    # organisms contain dots themselves (Arabidopsis AT1G01010.1, C. elegans F21C3.3, yeast YAL001C.1).
    prefix = re.compile(rf"^{taxid}\.")
    ids = list(dict.fromkeys(prefix.sub("", i) for i in ids if i))[:MAX_IDS]
    if not ids:
        raise GeneMapError(422, "No genes to map.")
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers) as client:
            organisms = await _organism_ids(client, base)
            organism = organisms.get(taxid) or organisms.get(TAXID_ALIASES.get(taxid, -1))
            if not organism:
                raise GeneMapError(422, f"g:Profiler does not support the organism with taxonomy id {taxid}.")
            genes: dict[str, dict] = {i: {"entrez": [], "uniprot": [], "hgnc": [], "symbol": "", "description": "", "orthologs": []} for i in ids}
            for key, target in TARGETS.items():
                r = await client.post(
                    f"{base}/api/convert/convert/",
                    json={"organism": organism, "target": target, "query": ids, "numeric_ns": "ENTREZGENE_ACC", "output": "json"},
                )
                r.raise_for_status()
                for incoming, rows in _first_hits(r.json().get("result", [])).items():
                    g = genes.get(incoming)
                    if g is None:
                        continue
                    values = list(dict.fromkeys(str(x["converted"]) for x in rows))
                    if key == "symbol":
                        g["symbol"] = values[0]
                        g["description"] = str(rows[0].get("description") or "").split(" [Source")[0]
                    else:
                        g[key] = values
            ortholog_organism = None
            if ortholog_taxid:
                ortholog_organism = organisms.get(ortholog_taxid) or organisms.get(TAXID_ALIASES.get(ortholog_taxid, -1))
                if not ortholog_organism:
                    raise GeneMapError(422, f"g:Profiler does not support the organism with taxonomy id {ortholog_taxid}.")
                r = await client.post(
                    f"{base}/api/orth/orth/",
                    json={"organism": organism, "target": ortholog_organism, "query": ids, "output": "json"},
                )
                r.raise_for_status()
                for incoming, rows in _first_hits(r.json().get("result", [])).items():
                    g = genes.get(incoming)
                    if g is not None:
                        g["orthologs"] = [
                            {"gene": str(x.get("ortholog_ensg") or ""), "symbol": str(x.get("name") or "")}
                            for x in rows
                            if x.get("ortholog_ensg") and x.get("ortholog_ensg") != "N/A"
                        ]
    except httpx.TimeoutException as exc:
        raise GeneMapError(504, "g:Profiler did not answer in time. Please try again.") from exc
    except httpx.HTTPError as exc:
        raise GeneMapError(502, "g:Profiler could not be reached. Please try again later.") from exc
    except (ValueError, TypeError, AttributeError, KeyError) as exc:  # not JSON, or not the expected shape
        raise GeneMapError(502, "g:Profiler gave an unexpected answer. Please try again later.") from exc
    return {"organism": organism, "ortholog_organism": ortholog_organism, "genes": genes}
