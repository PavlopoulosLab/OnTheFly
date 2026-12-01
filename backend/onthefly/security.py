"""HTTP-level protections (see docs/ARCHITECTURE.md, Hardening).

- SecurityHeadersMiddleware: nosniff, no referrer, no framing, and a Content-Security-Policy for the web app
  (inline scripts of index.html are allowed by their SHA-256 hash, computed at start-up).
- RangeGuardMiddleware: drops multi-range or very long Range headers (quadratic range parsing, CVE-2025-62727;
  Starlette is also upgraded) - OnTheFly never needs more than one range.
- CrossSiteGuardMiddleware: refuses state-changing /api requests that a browser marks as coming from another site
  (Sec-Fetch-Site: cross-site, or an Origin that is not this host), so other web sites cannot make their visitors'
  browsers start conversions here. API clients (curl, scripts) send neither header and are not affected.
- ClientLimits: per-client (IP) limits on conversions in flight and on request rates, with 429 + Retry-After.
"""

from __future__ import annotations

import base64
import hashlib
import re
import time
from collections import deque
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

_INLINE_SCRIPT = re.compile(rb"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", re.S | re.I)


def inline_script_hashes(index_html: Path | None) -> list[str]:
    """CSP source expressions ('sha256-…') for the inline scripts of the built index.html."""
    if index_html is None or not index_html.is_file():
        return []
    hashes = []
    for body in _INLINE_SCRIPT.findall(index_html.read_bytes()):
        digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
        hashes.append(f"'sha256-{digest}'")
    return hashes


def content_security_policy(script_hashes: list[str]) -> str:
    script_src = " ".join(["'self'", *script_hashes])
    return "; ".join(
        [
            "default-src 'self'",
            f"script-src {script_src}",
            # React and pdf.js set inline style attributes (positions of text-layer spans, colours).
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            # pdf.js runs its worker from our origin (and may use blob: URLs for fonts/images).
            "worker-src 'self' blob:",
            "connect-src 'self'",
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ]
    )


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp, csp: str):
        self.app = app
        self.csp = csp.encode()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope.get("path", "")

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"content-security-policy"]
                existing = {k.lower() for k, _ in headers}
                extra = [
                    (b"x-content-type-options", b"nosniff"),
                    (b"referrer-policy", b"no-referrer"),
                    (b"x-frame-options", b"DENY"),
                    (b"cross-origin-opener-policy", b"same-origin"),
                ]
                # User documents: never run anything inside them, never let them be framed.
                csp = b"sandbox; default-src 'none'; frame-ancestors 'none'" if path.startswith("/api/documents/") else self.csp
                extra.append((b"content-security-policy", csp))
                headers += [(k, v) for k, v in extra if k not in existing or k == b"content-security-policy"]
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


class RangeGuardMiddleware:
    """Removes Range headers with several ranges or of unusual length; the file is then sent whole."""

    MAX_LENGTH = 200

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            headers = scope.get("headers") or []
            if any(k == b"range" and (b"," in v or len(v) > self.MAX_LENGTH) for k, v in headers):
                scope = {**scope, "headers": [(k, v) for k, v in headers if k != b"range"]}
        await self.app(scope, receive, send)


def _host_of(value: str) -> str:
    return (urlsplit(value).hostname or "").lower() if "://" in value else value.split(":")[0].lower()


class CrossSiteGuardMiddleware:
    """403 for POST/PUT/PATCH/DELETE on /api/ that a browser sends on behalf of another site."""

    UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}

    def __init__(self, app: ASGIApp):
        self.app = app

    @staticmethod
    def is_cross_site(headers: dict[str, str]) -> bool:
        # Modern browsers say where a request comes from (Sec-Fetch-Site); "same-site" (another subdomain of
        # the same site) and "none" (typed by the user) are accepted.
        fetch_site = headers.get("sec-fetch-site", "")
        if fetch_site:
            return fetch_site == "cross-site"
        # Older browsers: compare the Origin with the Host the request was sent to.
        origin = headers.get("origin", "")
        if not origin:
            return False  # not a browser cross-site request (curl, scripts, same-origin GET-style requests)
        if origin == "null":
            return True  # sandboxed frames, file:// pages
        host = headers.get("x-forwarded-host") or headers.get("host", "")
        return _host_of(origin) != _host_of(host.split(",")[0].strip())

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("method") in self.UNSAFE and scope.get("path", "").startswith("/api/"):
            headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers") or []}
            if self.is_cross_site(headers):
                await JSONResponse(
                    status_code=403, content={"detail": "Requests from other web sites are not accepted."}
                )(scope, receive, send)
                return
        await self.app(scope, receive, send)


class ClientLimits:
    """In-memory, per-process limits per client address (behind a trusted proxy: the forwarded address)."""

    def __init__(self, max_in_flight: int, rates: dict[str, tuple[int, float]]):
        self.max_in_flight = max_in_flight
        self.rates = rates  # bucket -> (requests, per seconds)
        self.in_flight: dict[str, int] = {}
        self.events: dict[tuple[str, str], deque[float]] = {}

    def check_rate(self, client: str, bucket: str) -> None:
        limit, window = self.rates[bucket]
        now = time.monotonic()
        q = self.events.setdefault((client, bucket), deque())
        while q and now - q[0] > window:
            q.popleft()
        if len(q) >= limit:
            retry = max(1, int(window - (now - q[0])) + 1)
            raise HTTPException(
                429,
                f"Too many requests from your address; please wait {retry} seconds and try again.",
                headers={"Retry-After": str(retry)},
            )
        q.append(now)
        if len(self.events) > 50_000:  # forget idle clients
            for key in [k for k, v in self.events.items() if not v or now - v[-1] > 3600][:10_000]:
                del self.events[key]

    def acquire(self, client: str) -> None:
        if self.in_flight.get(client, 0) >= self.max_in_flight:
            raise HTTPException(
                429,
                f"At most {self.max_in_flight} documents can be converted at the same time from one address; "
                "please wait for the others to finish.",
                headers={"Retry-After": "10"},
            )
        self.in_flight[client] = self.in_flight.get(client, 0) + 1

    def release(self, client: str) -> None:
        n = self.in_flight.get(client, 1) - 1
        if n <= 0:
            self.in_flight.pop(client, None)
        else:
            self.in_flight[client] = n
