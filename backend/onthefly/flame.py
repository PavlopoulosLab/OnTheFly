"""Hand-off of gene lists to Flame 3.0 (POST {FLAME_URL}/api/legacy), which does the functional enrichment.

Flame's limits (api/helpers.R, api/routes/legacy.R): at most 10 lists, 20,000 ids per list, names of
at most 80 characters, ids matching ^[A-Za-z0-9_.:-]+$ (de-duplicated case-insensitively). Errors come
back as {"error": "..."} with a 4xx/5xx status; success is 201 {"workspace", "url", "lists"}.
"""

from __future__ import annotations

import logging
import re
from urllib.parse import urljoin, urlsplit

import httpx

from .config import USER_AGENT

log = logging.getLogger(__name__)

MAX_LISTS = 10
MAX_IDS_PER_LIST = 20_000
# Stricter than Flame's 80 so names stay readable in Flame's UI; the web app shortens names to the same length.
MAX_NAME_CHARS = 60
TIMEOUT = httpx.Timeout(60.0, connect=15.0)

_ID_RE = re.compile(r"^[A-Za-z0-9_.:\-]+$")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
# "organism" is the one reserved key of the legacy JSON body.
_RESERVED = {"organism"}


class FlameError(Exception):
    """Problem talking to Flame (HTTP 502) or a request Flame would refuse (HTTP 400)."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _clean_name(name: str, index: int) -> str:
    name = " ".join(_CONTROL_RE.sub(" ", name or "").split())
    if not name:
        name = f"List {index}"
    if len(name) > MAX_NAME_CHARS:
        name = name[: MAX_NAME_CHARS - 1].rstrip() + "…"
    return name


def _unique_name(name: str, taken: set[str]) -> str:
    if name.lower() in _RESERVED:
        name = f"{name} list"
    candidate, n = name, 2
    while candidate in taken:
        suffix = f" ({n})"
        candidate = name[: MAX_NAME_CHARS - len(suffix)].rstrip() + suffix
        n += 1
    taken.add(candidate)
    return candidate


def _clean_ids(genes: list[str]) -> list[str]:
    seen: set[str] = set()
    ids: list[str] = []
    for gene in genes:
        gene = (gene or "").strip()
        if not gene or not _ID_RE.match(gene) or gene.lower() in seen:
            continue
        seen.add(gene.lower())
        ids.append(gene)
    return ids


def build_payload(organism: int, lists: list[dict], organisms: dict[int, dict]) -> dict:
    """Validate and build Flame's legacy JSON body. Raises FlameError(400) for requests Flame would refuse."""
    info = organisms.get(organism)
    if info is None:
        raise FlameError(400, f"Unknown organism (NCBI taxonomy id {organism}).")
    if not info.get("inFlame"):
        raise FlameError(400, f"Flame does not support {info.get('species') or organism}; choose another organism.")

    body: dict = {}
    taken: set[str] = set()
    for index, item in enumerate(lists, start=1):
        ids = _clean_ids(item.get("genes") or [])
        if not ids:
            continue  # Flame drops empty lists too
        name = _unique_name(_clean_name(item.get("name") or "", index), taken)
        if len(ids) > MAX_IDS_PER_LIST:
            raise FlameError(400, f'The list "{name}" has {len(ids):,} genes; Flame accepts at most {MAX_IDS_PER_LIST:,} per list.')
        body[name] = ids
    if not body:
        raise FlameError(400, "There are no genes to send. Select at least one gene or protein.")
    if len(body) > MAX_LISTS:
        raise FlameError(400, f"Flame accepts at most {MAX_LISTS} lists at a time; {len(body)} were given.")
    body["organism"] = organism
    return body


def _flame_message(response: httpx.Response) -> str:
    """Flame's own error message ({"error": ...}), or a short excerpt of the body."""
    try:
        data = response.json()
        if isinstance(data, dict):
            for key in ("error", "detail", "message"):
                if isinstance(data.get(key), str) and data[key].strip():
                    return data[key].strip()
                if isinstance(data.get(key), list) and data[key]:
                    return str(data[key][0])
    except ValueError:
        pass
    text = " ".join(response.text.split())
    return text[:200] if text and "<" not in text[:1] else ""


def workspace_link(base_url: str, link: str, allowed_hosts: set[str] | None = None) -> str:
    """Flame's workspace link made absolute; FlameError(502) unless it is http(s) on an allowed host.

    The browser opens this link, so it must not be anything Flame (or whoever answers in its name)
    chooses: no javascript: or data: URLs, no other sites.
    """
    url = urljoin(base_url.rstrip("/") + "/", link.strip())
    parts = urlsplit(url)
    hosts = {h.lower() for h in (allowed_hosts or {urlsplit(base_url).hostname or ""}) if h}
    # flame-enrich.org answers with links on www.flame-enrich.org: treat a host and its www. form as the same site.
    hosts |= {f"www.{h}" for h in hosts if not h.startswith("www.")} | {h[4:] for h in hosts if h.startswith("www.")}
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.hostname.lower() not in hosts:
        log.warning("Flame returned an unexpected workspace link: %r", link[:200])
        raise FlameError(502, "Flame returned an unexpected workspace link, so it was not opened.")
    return url


async def send_to_flame(base_url: str, payload: dict, allowed_hosts: set[str] | None = None) -> dict:
    """POST the lists to Flame; returns a FlameResponse dict. Raises FlameError(502) on any failure.

    `allowed_hosts`: hosts the returned workspace link may point to (default: the host of base_url).
    """
    base = base_url.rstrip("/")
    endpoint = base + "/api/legacy"
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers) as client:
            response = await client.post(endpoint, json=payload)
    except httpx.TimeoutException:
        raise FlameError(502, f"Flame ({base}) did not answer in time. Please try again later.") from None
    except httpx.TransportError as exc:
        raise FlameError(502, f"Flame ({base}) could not be reached ({exc.__class__.__name__}). Please try again later.") from None

    if not 200 <= response.status_code < 300:
        message = _flame_message(response)
        log.warning("Flame refused the request: HTTP %d %s", response.status_code, message)
        raise FlameError(
            502, f"Flame refused the request (HTTP {response.status_code})" + (f": {message}" if message else ".")
        )
    try:
        data = response.json()
    except ValueError:
        raise FlameError(502, "Flame answered with something that is not JSON.") from None
    if not isinstance(data, dict) or not isinstance(data.get("url"), str) or not data["url"]:
        raise FlameError(502, "Flame did not return a workspace link.")

    lists = []
    for item in data.get("lists") or []:
        if isinstance(item, dict) and isinstance(item.get("name"), str):
            entry: dict = {"name": item["name"]}
            if isinstance(item.get("size"), int):
                entry["size"] = item["size"]
            lists.append(entry)
    return {
        # Flame returns a relative link when its public URL is not configured.
        "url": workspace_link(base, data["url"], allowed_hosts),
        "workspace": str(data.get("workspace") or ""),
        "lists": lists,
    }
