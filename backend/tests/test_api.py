"""REST API through FastAPI's TestClient, with the tagger, STRING and Flame mocked."""

from __future__ import annotations

import json
import os
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from onthefly.main import create_app

from .conftest import EXAMPLES, FLAME, STRING, TAGGER, fake_tagger_handler, make_settings, mock_upstream, read_fixture


# ---- configuration --------------------------------------------------------------------------------


def test_health_config_organisms(client):
    assert client.get("/api/health").json() == {"status": "ok"}
    config = client.get("/api/config").json()
    assert config["maxFileMB"] == 10 and config["maxFiles"] == 10
    assert ".pdf" in config["acceptedExtensions"] and ".xml" in config["acceptedExtensions"]
    assert all(e.startswith(".") and e == e.lower() for e in config["acceptedExtensions"])
    assert config["converters"] == {"libreoffice": False, "ocr": False, "ghostscript": False}
    assert config["flameUrl"] == FLAME and config["taggerUrl"] == TAGGER
    assert config["version"] == "3.0.0"
    organisms = client.get("/api/organisms").json()
    human = next(o for o in organisms if o["taxid"] == 9606)
    assert human == {"taxid": 9606, "species": "Homo sapiens", "common": "Human", "inFlame": True}


def test_unknown_api_path_is_json_404(client):
    response = client.get("/api/nope")
    assert response.status_code == 404 and "detail" in response.json()


# ---- documents ----------------------------------------------------------------------------------


def test_upload_text_file_roundtrip(client, settings):
    data = (EXAMPLES / "example_txt.txt").read_bytes()
    response = client.post("/api/documents", files={"file": ("../../etc/My notes.txt", data, "text/plain")})
    assert response.status_code == 201, response.text
    info = response.json()
    assert set(info) == {"id", "name", "pdfUrl", "sizeBytes", "sourceFormat", "warnings"}
    assert info["name"] == "My notes.txt"  # directories stripped
    assert info["sizeBytes"] == len(data)
    assert info["sourceFormat"] == "text"
    assert info["pdfUrl"] == f"/api/documents/{info['id']}/pdf"
    stored = sorted(p.name for p in (settings.storage_dir / info["id"]).iterdir())
    assert stored == ["document.pdf", "meta.json", "original.txt"]

    pdf = client.get(info["pdfUrl"])
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF")
    assert "My%20notes.pdf" in pdf.headers["content-disposition"]

    assert client.delete(f"/api/documents/{info['id']}").status_code == 204
    assert client.get(info["pdfUrl"]).status_code == 404
    assert client.delete(f"/api/documents/{info['id']}").status_code == 204  # idempotent


def test_upload_pdf_example(client):
    data = (EXAMPLES / "pdf_file_1.pdf").read_bytes()
    response = client.post("/api/documents", files={"file": ("pdf_file_1.pdf", data, "application/pdf")})
    assert response.status_code == 201
    info = response.json()
    assert info["sourceFormat"] == "pdf" and info["warnings"] == []
    assert client.get(info["pdfUrl"]).content == data


def test_upload_too_large_is_413(tmp_path):
    app = create_app(make_settings(tmp_path, max_file_mb=1))
    with TestClient(app) as c:
        big = b"TP53 " * (300 * 1024)  # 1.5 MB
        response = c.post("/api/documents", files={"file": ("big.txt", big, "text/plain")})
        assert response.status_code == 413
        assert "1 MB" in response.json()["detail"]
        # Nothing is left behind.
        assert list((tmp_path / "store").iterdir()) == []


def test_upload_bad_extension_is_415(client, settings):
    response = client.post("/api/documents", files={"file": ("virus.exe", b"MZ....", "application/octet-stream")})
    assert response.status_code == 415
    assert ".exe" in response.json()["detail"]
    response = client.post("/api/documents", files={"file": ("noext", b"hello", "text/plain")})
    assert response.status_code == 415
    assert list(settings.storage_dir.iterdir()) == []


def test_upload_mismatched_content_is_415(client):
    response = client.post("/api/documents", files={"file": ("paper.pdf", b"not a pdf at all", "application/pdf")})
    assert response.status_code == 415


def test_upload_needing_missing_converter_is_503(client):
    data = (EXAMPLES / "msword_example.docx").read_bytes()
    response = client.post("/api/documents", files={"file": ("a.docx", data, "application/octet-stream")})
    assert response.status_code == 503
    assert "LibreOffice" in response.json()["detail"]


def test_upload_without_file_field_is_400(client):
    response = client.post("/api/documents", files={"other": ("a.txt", b"x", "text/plain")})
    assert response.status_code == 400
    response = client.post("/api/documents", json={"file": "x"})
    assert response.status_code == 400


def test_text_document(client):
    response = client.post("/api/documents/text", json={"name": "Abstract", "text": "TP53 binds MDM2.\n"})
    assert response.status_code == 201, response.text
    info = response.json()
    assert info["name"] == "Abstract" and info["sourceFormat"] == "text"
    assert client.get(info["pdfUrl"]).content.startswith(b"%PDF")

    unnamed = client.post("/api/documents/text", json={"text": "BRCA1"}).json()
    assert unnamed["name"] == "Pasted text"


def test_text_document_errors(tmp_path, client):
    assert client.post("/api/documents/text", json={"text": "   "}).status_code == 422
    bad = client.post("/api/documents/text", json={"name": "x"})
    assert bad.status_code == 422 and isinstance(bad.json()["detail"], str)
    assert client.post("/api/documents/text", content=b"{not json").status_code == 422
    app = create_app(make_settings(tmp_path / "small", max_file_mb=1))
    with TestClient(app) as c:
        assert c.post("/api/documents/text", json={"text": "x" * (1024 * 1024 + 1)}).status_code == 413


def test_retention_cleanup(tmp_path):
    settings = make_settings(tmp_path, retention_hours=1)
    old = settings.storage_dir / ("a" * 32)
    old.mkdir(parents=True)
    past = time.time() - 2 * 3600
    os.utime(old, (past, past))
    fresh = settings.storage_dir / ("b" * 32)
    fresh.mkdir()
    with TestClient(create_app(settings)):  # cleanup runs at startup
        pass
    assert not old.exists() and fresh.exists()


# ---- annotation ----------------------------------------------------------------------------------


def test_annotate_with_mocked_tagger(client):
    pages = ["The 🧬 TP53 protein and p53.\n", "", "COX-2 and aspirin"]
    with mock_upstream() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(side_effect=fake_tagger_handler)
        response = client.post("/api/annotate", json={"taxid": 9606, "categories": ["protein", "chemical"], "pages": pages})
    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body["pages"]) == 3
    assert body["pages"][0]["matches"] == [
        {"start": 7, "end": 11, "key": "06543376e7415004562dd473f403abdd"},  # after the emoji (2 UTF-16 units)
        {"start": 24, "end": 27, "key": "06543376e7415004562dd473f403abdd"},
    ]
    assert body["pages"][1]["matches"] == []
    assert len(body["entities"]["8cd3f347e6556f1747bf58f4db4ca34c"]) == 2  # ambiguous
    assert body["warnings"] == []


def test_annotate_with_real_fixture(client):
    with mock_upstream() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(return_value=httpx.Response(200, text=read_fixture("tagger_gethtml.html")))
        body = client.post(
            "/api/annotate",
            json={"taxid": 9606, "categories": ["protein", "organism"], "pages": [read_fixture("tagger_input.txt")]},
        ).json()
    # Only the requested categories are kept.
    types = {ref["type"] for refs in body["entities"].values() for ref in refs}
    assert types == {9606, -2}


def test_annotate_tagger_down_is_502(client):
    with mock_upstream() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(side_effect=httpx.ConnectError("down"))
        response = client.post("/api/annotate", json={"taxid": 9606, "categories": ["protein"], "pages": ["TP53"]})
    assert response.status_code == 502
    assert "tagger" in response.json()["detail"]


def test_annotate_validation(client):
    response = client.post("/api/annotate", json={"taxid": 9606, "categories": ["genes"], "pages": ["x"]})
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str) and "categories" in response.json()["detail"]
    assert client.post("/api/annotate", json={"taxid": 0, "categories": [], "pages": []}).status_code == 422


# ---- STRING names --------------------------------------------------------------------------------


def test_resolve_with_mocked_string(client):
    rows = [
        {"queryIndex": 0, "stringId": "9606.ENSP00000269305", "preferredName": "TP53", "annotation": "Cellular tumor antigen p53; " + "x" * 400},
        {"queryIndex": 2, "stringId": "9606.ENSP00000418960", "preferredName": "BRCA1", "annotation": "annotation not available"},
    ]
    with mock_upstream() as mock:
        route = mock.post(f"{STRING}/api/json/get_string_ids").mock(return_value=httpx.Response(200, json=rows))
        body = client.post(
            "/api/resolve", json={"taxid": 9606, "ids": ["ENSP00000269305", "ENSPUNKNOWN", "ENSP00000418960", "ENSP00000269305"]}
        ).json()
        sent = dict(httpx.QueryParams(route.calls[0].request.content.decode()))
    assert sent["identifiers"] == "9606.ENSP00000269305\r9606.ENSPUNKNOWN\r9606.ENSP00000418960"
    assert sent["species"] == "9606" and sent["limit"] == "1" and sent["caller_identity"] == "onthefly"
    proteins = body["proteins"]
    assert set(proteins) == {"ENSP00000269305", "ENSP00000418960"}
    assert proteins["ENSP00000269305"]["name"] == "TP53"
    assert proteins["ENSP00000269305"]["id"] == "ENSP00000269305"
    assert len(proteins["ENSP00000269305"]["annotation"]) <= 300
    assert proteins["ENSP00000418960"]["annotation"] == ""


def test_resolve_failure_is_empty(client):
    with mock_upstream() as mock:
        mock.post(f"{STRING}/api/json/get_string_ids").mock(return_value=httpx.Response(500))
        response = client.post("/api/resolve", json={"taxid": 9606, "ids": ["ENSP00000269305"]})
    assert response.status_code == 200
    assert response.json() == {"proteins": {}}


# ---- Flame ----------------------------------------------------------------------------------------


FLAME_OK = {
    "workspace": "0123456789abcdef0123456789abcdef",
    "url": "https://flame.test/w/0123456789abcdef0123456789abcdef",
    "lists": [{"id": "a1", "name": "paper.pdf", "size": 2, "ids": ["ENSP1", "ENSP2"]}],
}


def test_flame_success(client):
    with mock_upstream() as mock:
        route = mock.post(f"{FLAME}/api/legacy").mock(return_value=httpx.Response(201, json=FLAME_OK))
        response = client.post(
            "/api/flame",
            json={
                "organism": 9606,
                "lists": [
                    {"name": "paper.pdf", "genes": ["ENSP1", "ENSP2", "ensp1", " ENSP2 ", "bad id!"]},
                    {"name": "paper.pdf", "genes": ["ENSP3"]},
                    {"name": "empty", "genes": []},
                    {"name": "organism", "genes": ["ENSP4"]},
                    {"name": "", "genes": ["ENSP5"]},
                ],
            },
        )
    assert response.status_code == 200, response.text
    assert response.json() == {"url": FLAME_OK["url"], "workspace": FLAME_OK["workspace"], "lists": [{"name": "paper.pdf", "size": 2}]}
    sent = json.loads(route.calls[0].request.content)
    assert sent == {
        "paper.pdf": ["ENSP1", "ENSP2"],
        "paper.pdf (2)": ["ENSP3"],
        "organism list": ["ENSP4"],
        "List 5": ["ENSP5"],
        "organism": 9606,
    }


def test_flame_relative_url_is_made_absolute(client):
    with mock_upstream() as mock:
        mock.post(f"{FLAME}/api/legacy").mock(return_value=httpx.Response(201, json={**FLAME_OK, "url": "/w/abc"}))
        body = client.post("/api/flame", json={"organism": 9606, "lists": [{"name": "a", "genes": ["TP53"]}]}).json()
    assert body["url"] == f"{FLAME}/w/abc"


def test_flame_long_names_are_shortened(client):
    with mock_upstream() as mock:
        route = mock.post(f"{FLAME}/api/legacy").mock(return_value=httpx.Response(201, json=FLAME_OK))
        client.post("/api/flame", json={"organism": 9606, "lists": [{"name": "n" * 200, "genes": ["TP53"]}]})
    (name,) = [k for k in json.loads(route.calls[0].request.content) if k != "organism"]
    assert len(name) <= 60


def test_flame_error_message_is_passed_on(client):
    with mock_upstream() as mock:
        mock.post(f"{FLAME}/api/legacy").mock(
            return_value=httpx.Response(429, json={"error": "Too many new workspaces from this address; try again later."})
        )
        response = client.post("/api/flame", json={"organism": 9606, "lists": [{"name": "a", "genes": ["TP53"]}]})
    assert response.status_code == 502
    detail = response.json()["detail"]
    assert "HTTP 429" in detail and "Too many new workspaces" in detail


def test_flame_unreachable_is_502(client):
    with mock_upstream() as mock:
        mock.post(f"{FLAME}/api/legacy").mock(side_effect=httpx.ConnectError("Name or service not known"))
        response = client.post("/api/flame", json={"organism": 9606, "lists": [{"name": "a", "genes": ["TP53"]}]})
    assert response.status_code == 502
    assert "could not be reached" in response.json()["detail"]


def test_flame_timeout_is_502(client):
    with mock_upstream() as mock:
        mock.post(f"{FLAME}/api/legacy").mock(side_effect=httpx.ReadTimeout("slow"))
        response = client.post("/api/flame", json={"organism": 9606, "lists": [{"name": "a", "genes": ["TP53"]}]})
    assert response.status_code == 502
    assert "did not answer" in response.json()["detail"]


def test_flame_non_json_answer_is_502(client):
    with mock_upstream() as mock:
        mock.post(f"{FLAME}/api/legacy").mock(return_value=httpx.Response(201, text="<html>ok</html>"))
        response = client.post("/api/flame", json={"organism": 9606, "lists": [{"name": "a", "genes": ["TP53"]}]})
    assert response.status_code == 502


@pytest.mark.parametrize(
    "body,message",
    [
        ({"organism": 13037, "lists": [{"name": "a", "genes": ["X"]}]}, "Flame does not support"),
        ({"organism": 1, "lists": [{"name": "a", "genes": ["X"]}]}, "Unknown organism"),
        ({"organism": 9606, "lists": [{"name": "a", "genes": []}]}, "no genes"),
        ({"organism": 9606, "lists": [{"name": f"l{i}", "genes": ["X"]} for i in range(11)]}, "at most 10 lists"),
        ({"organism": 9606, "lists": [{"name": "a", "genes": [f"G{i}" for i in range(20001)]}]}, "at most 20,000"),
    ],
)
def test_flame_rejected_before_sending(client, body, message):
    with mock_upstream(assert_all_called=False) as mock:
        route = mock.post(f"{FLAME}/api/legacy")
        response = client.post("/api/flame", json=body)
        assert route.call_count == 0
    assert response.status_code == 400
    assert message in response.json()["detail"]


# ---- web app -------------------------------------------------------------------------------------


def test_spa_is_served_with_fallback(tmp_path):
    static = tmp_path / "dist"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>OnTheFly</title>")
    (static / "assets" / "app.js").write_text("console.log(1)")
    with TestClient(create_app(make_settings(tmp_path, static_dir=static))) as c:
        assert "OnTheFly" in c.get("/").text
        assert "OnTheFly" in c.get("/help").text  # client-side route
        assert c.get("/assets/app.js").text == "console.log(1)"
        assert "immutable" in c.get("/assets/app.js").headers["cache-control"]
        assert c.get("/assets/missing.js").status_code == 404
        assert c.get("/../../etc/passwd").status_code in (404, 200) and "root:" not in c.get("/../../etc/passwd").text
        api = c.get("/api/unknown")
        assert api.status_code == 404 and api.headers["content-type"].startswith("application/json")
        assert c.get("/api/health").json() == {"status": "ok"}


def test_no_spa_without_build(client):
    assert client.get("/").status_code == 404
