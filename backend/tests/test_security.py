"""HTTP hardening: security headers, CSP, cross-site guard, Range guard, rate and in-flight limits."""

from __future__ import annotations

import base64
import hashlib
import threading
import time

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from onthefly import convert as convert_module
from onthefly.convert import ConversionError, conversion_job
from onthefly.main import create_app
from onthefly.security import ClientLimits, CrossSiteGuardMiddleware, inline_script_hashes

from .conftest import make_settings

INDEX = b"""<!doctype html><html><head>
<script>document.documentElement.dataset.theme = 'light'</script>
<script type="module" src="/assets/app.js"></script>
</head><body><div id="root"></div></body></html>"""


@pytest.fixture
def app_client(tmp_path):
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_bytes(INDEX)
    with TestClient(create_app(make_settings(tmp_path, static_dir=static))) as c:
        yield c


def test_security_headers_and_csp_with_inline_script_hash(app_client):
    response = app_client.get("/")
    assert response.status_code == 200
    h = response.headers
    assert h["x-content-type-options"] == "nosniff"
    assert h["referrer-policy"] == "no-referrer"
    assert h["x-frame-options"] == "DENY"
    csp = h["content-security-policy"]
    body = b"document.documentElement.dataset.theme = 'light'"
    digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
    assert f"'sha256-{digest}'" in csp
    assert "frame-ancestors 'none'" in csp and "object-src 'none'" in csp
    assert "'unsafe-eval'" not in csp


def test_inline_script_hashes_skip_external_scripts(tmp_path):
    index = tmp_path / "index.html"
    index.write_bytes(INDEX)
    assert len(inline_script_hashes(index)) == 1
    assert inline_script_hashes(tmp_path / "missing.html") == []


def test_document_pdf_is_sandboxed_and_not_stored(tmp_path, client):
    doc = client.post("/api/documents/text", json={"text": "BRCA1 and TP53"}).json()
    response = client.get(doc["pdfUrl"])
    assert response.status_code == 200
    assert response.headers["content-security-policy"].startswith("sandbox")
    assert response.headers["cache-control"] == "private, no-store"


def test_multi_range_requests_get_the_whole_file(tmp_path, client):
    doc = client.post("/api/documents/text", json={"text": "BRCA1 and TP53"}).json()
    single = client.get(doc["pdfUrl"], headers={"Range": "bytes=0-9"})
    assert single.status_code == 206 and len(single.content) == 10
    many = client.get(doc["pdfUrl"], headers={"Range": "bytes=" + ",".join(f"{i}-{i}" for i in range(500))})
    assert many.status_code == 200 and many.content.startswith(b"%PDF")


@pytest.mark.parametrize(
    "headers, blocked",
    [
        ({"Sec-Fetch-Site": "cross-site", "Origin": "https://evil.example"}, True),
        ({"Sec-Fetch-Site": "same-origin", "Origin": "http://testserver"}, False),
        ({"Origin": "https://evil.example"}, True),  # older browser without Sec-Fetch-Site
        ({"Origin": "http://testserver"}, False),
        ({"Origin": "null"}, True),
        ({}, False),  # curl and scripts
    ],
)
def test_cross_site_requests_are_refused(client, headers, blocked):
    response = client.post("/api/documents/text", json={"text": "BRCA1"}, headers=headers)
    assert (response.status_code == 403) is blocked
    if not blocked:
        assert response.status_code == 201


def test_cross_site_guard_uses_the_forwarded_host():
    guard = CrossSiteGuardMiddleware.is_cross_site
    assert not guard({"origin": "https://onthefly.example", "host": "backend:8080", "x-forwarded-host": "onthefly.example"})
    assert guard({"origin": "https://evil.example", "host": "backend:8080", "x-forwarded-host": "onthefly.example"})


def test_cross_site_get_is_allowed(client):
    assert client.get("/api/config", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 200


def test_rate_limit_returns_429_with_retry_after():
    limits = ClientLimits(3, {"x": (2, 60.0)})
    limits.check_rate("a", "x")
    limits.check_rate("a", "x")
    with pytest.raises(HTTPException) as err:
        limits.check_rate("a", "x")
    assert err.value.status_code == 429 and int(err.value.headers["Retry-After"]) > 0
    limits.check_rate("b", "x")  # other clients are not affected


def test_in_flight_limit_per_client():
    limits = ClientLimits(2, {})
    limits.acquire("a")
    limits.acquire("a")
    with pytest.raises(HTTPException) as err:
        limits.acquire("a")
    assert err.value.status_code == 429
    limits.acquire("b")
    limits.release("a")
    limits.acquire("a")


def test_api_docs_are_off_by_default(tmp_path, client):
    assert client.get("/api/docs").status_code == 404
    with TestClient(create_app(make_settings(tmp_path / "docs", api_docs=True))) as c:
        assert c.get("/api/docs").status_code == 200


def test_annotate_request_size_is_capped(client):
    pages = ["x" * 1_000_000] * 4
    response = client.post("/api/annotate", json={"taxid": 9606, "categories": ["protein"], "pages": pages})
    assert response.status_code == 413


def test_conversion_has_one_overall_deadline(tmp_path):
    started = time.monotonic()
    with conversion_job(2), pytest.raises(ConversionError):
        # Each step may have a long timeout of its own; the job's deadline still stops it.
        convert_module._run(["sleep", "30"], tmp_path, 60, "The test tool")
    assert time.monotonic() - started < 6


def test_cancelled_conversion_kills_the_tool(tmp_path):
    cancel = threading.Event()
    threading.Timer(0.5, cancel.set).start()
    started = time.monotonic()
    with conversion_job(60, cancel), pytest.raises(ConversionError) as err:
        convert_module._run(["sleep", "30"], tmp_path, 60, "The test tool")
    assert err.value.status == 499
    assert time.monotonic() - started < 5
