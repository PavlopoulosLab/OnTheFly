"""Send a co-occurrence network to NORMA (https://normaviz.org) or Arena3Dweb (https://www.arena3d.org).

Both are network viewers of the Pavlopoulos Lab with an API that stores a network and returns a link that opens
it. The entity types become NORMA annotation groups (drawn as hulls) and Arena3Dweb layers. The calls go through
the OnTheFly server (fixed hosts, NORMA_URL / ARENA3D_URL), and the returned link must point to that host.
"""

from __future__ import annotations

import re
from urllib.parse import urlsplit

import httpx

from .config import USER_AGENT

TIMEOUT = httpx.Timeout(90.0, connect=15.0)
MAX_NODES = 2000
MAX_EDGES = 10000
MAX_NAME = 200
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


class VizError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def clean_name(value: str) -> str:
    """Names without tabs/line breaks, at most MAX_NAME characters (both tools refuse others)."""
    return re.sub(r"[\t\r\n]+", " ", str(value)).strip()[:MAX_NAME]


def validate(nodes: list[dict], edges: list[dict]) -> tuple[list[dict], list[dict]]:
    if not edges:
        raise VizError(422, "The network has no links to send.")
    if len(nodes) > MAX_NODES or len(edges) > MAX_EDGES:
        raise VizError(413, f"The network is too large to send (at most {MAX_NODES:,} terms and {MAX_EDGES:,} links).")
    clean_nodes = []
    seen: set[str] = set()
    for n in nodes:
        name = clean_name(n.get("name", ""))
        if not name or name in seen:
            continue
        seen.add(name)
        color = n.get("color") if isinstance(n.get("color"), str) and COLOR_RE.match(n["color"]) else "#9aa5b1"
        clean_nodes.append(
            {
                "name": name,
                "group": clean_name(n.get("group") or "Other") or "Other",
                "color": color,
                "mentions": int(n.get("mentions") or 0),
            }
        )
    clean_edges = []
    for e in edges:
        s, t = clean_name(e.get("source", "")), clean_name(e.get("target", ""))
        if s in seen and t in seen and s != t:
            try:
                w = float(e.get("weight", 1))
            except (TypeError, ValueError):
                w = 1.0
            relation = clean_name(e.get("relation") or "")[:60] or "co-occurrence"
            clean_edges.append({"source": s, "target": t, "weight": w if w > 0 else 1.0, "relation": relation})
    if not clean_edges:
        raise VizError(422, "The network has no links to send.")
    return clean_nodes, clean_edges


def norma_payload(name: str, nodes: list[dict], edges: list[dict]) -> dict:
    groups: dict[str, dict] = {}
    for n in nodes:
        g = groups.setdefault(n["group"], {"name": n["group"], "members": [], "color": n["color"]})
        g["members"].append(n["name"])
    return {
        "name": clean_name(name) or "OnTheFly co-occurrence network",
        "edges": [{"source": e["source"], "target": e["target"], "weight": e["weight"], "type": e["relation"]} for e in edges],
        "nodes": [{"id": n["name"], "entity type": n["group"], "mentions": n["mentions"]} for n in nodes],
        "groups": list(groups.values()),
        "expression": {n["name"]: n["color"] for n in nodes},
        "settings": {"layout": "fr", "showGroupHulls": True, "hullStyle": "bubble"},
    }


def arena_payload(nodes: list[dict], edges: list[dict]) -> dict:
    layer = {n["name"]: n["group"] for n in nodes}
    used = {e["source"] for e in edges} | {e["target"] for e in edges}
    return {
        "edges": [
            {
                "source": e["source"],
                "target": e["target"],
                "source_layer": layer[e["source"]],
                "target_layer": layer[e["target"]],
                "weight": e["weight"],
                "channel": e["relation"],
            }
            for e in edges
        ],
        "nodes": [
            {
                "name": n["name"],
                "layer": n["group"],
                "color": n["color"],
                "description": f"{n['group']} · {n['mentions']} mentions (OnTheFly)",
            }
            for n in nodes
            if n["name"] in used
        ],
        "layout": "Fruchterman-Reingold",
    }


def _check_link(url: str, base_url: str) -> str:
    host = (urlsplit(url).hostname or "").lower()
    allowed = (urlsplit(base_url).hostname or "").lower()
    if not url.startswith(("https://", "http://")) or host not in {allowed, allowed.removeprefix("www."), f"www.{allowed}"}:
        raise VizError(502, "The viewer returned an unexpected link.")
    return url


async def send(tool: str, base_url: str, name: str, nodes: list[dict], edges: list[dict]) -> dict:
    """Store the network in NORMA or Arena3Dweb; returns {"tool", "url"}."""
    nodes, edges = validate(nodes, edges)
    if tool == "norma":
        endpoint, payload, label = f"{base_url}/api/external", norma_payload(name, nodes, edges), "NORMA"
    elif tool == "arena3d":
        endpoint, payload, label = f"{base_url}/api/open", arena_payload(nodes, edges), "Arena3Dweb"
    else:
        raise VizError(422, "Unknown viewer.")
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers) as client:
            response = await client.post(endpoint, json=payload)
    except httpx.TimeoutException as exc:
        raise VizError(504, f"{label} did not answer in time. Please try again.") from exc
    except httpx.TransportError as exc:
        raise VizError(502, f"{label} could not be reached. Please try again later.") from exc
    if response.status_code >= 400:
        detail = ""
        try:
            body = response.json()
            detail = str(body.get("detail") or body.get("error") or "")[:300]
        except ValueError:
            pass
        raise VizError(502, f"{label} refused the network (HTTP {response.status_code}){': ' + detail if detail else ''}.")
    try:
        url = str(response.json()["url"])
    except (ValueError, KeyError, TypeError) as exc:
        raise VizError(502, f"{label} returned an unexpected answer.") from exc
    return {"tool": tool, "url": _check_link(url, base_url)}
