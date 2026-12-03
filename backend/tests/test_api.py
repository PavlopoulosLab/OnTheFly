"""REST API through FastAPI's TestClient, with the tagger, STRING and Flame mocked."""

from __future__ import annotations

import json
import os
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from onthefly import main as main_module
from onthefly.config import Converters
from onthefly.main import create_app

from .conftest import EXAMPLES, FLAME, STRING, TAGGER, fake_tagger_handler, make_settings, mock_upstream, read_fixture


# ---- configuration --------------------------------------------------------------------------------


def test_health_config_organisms(client):
    assert client.get("/api/health").json() == {"status": "ok"}
    config = client.get("/api/config").json()
    assert config["maxFileMB"] == 50 and config["maxFiles"] == 30
    assert ".pdf" in config["acceptedExtensions"] and ".xml" in config["acceptedExtensions"]
    assert all(e.startswith(".") and e == e.lower() for e in config["acceptedExtensions"])
    assert config["converters"] == {"libreoffice": False, "ocr": False, "ghostscript": False}
    assert config["flameUrl"] == FLAME and config["taggerUrl"] == TAGGER
    assert config["version"] == "3.0.0"
    assert config["retentionHours"] == 24
    assert {".xlsx", ".xls", ".ods", ".xlsm"} <= set(config["acceptedExtensions"])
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
    not_json = {"Content-Type": "application/json"}
    assert client.post("/api/documents/text", content=b"{not json", headers=not_json).status_code == 422
    # Only JSON: a form or text/plain body (which another web site could send without CORS) is refused.
    assert client.post("/api/documents/text", content=b"text=BRCA1",
                       headers={"Content-Type": "application/x-www-form-urlencoded"}).status_code == 415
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


# ---- spreadsheets ---------------------------------------------------------------------------------


def test_upload_multi_sheet_workbook(client):
    data = (EXAMPLES / "excel_multi_sheet.xlsx").read_bytes()
    response = client.post("/api/documents", files={"file": ("Results 2024.xlsx", data, "application/octet-stream")})
    assert response.status_code == 201, response.text
    info = response.json()
    assert info["sourceFormat"] == "table" and info["warnings"] == []
    assert [s["name"] for s in info["sections"]] == [
        "1-gse48060-Normalized", "2-GSE60993-Normalized", "3-gse61144-Normalized", "4-gse66360-Normalized",
    ]  # fmt: skip
    assert info["sections"][0]["firstPage"] == 0
    stored = client.get(f"/api/documents/{info['id']}/pdf")
    assert stored.status_code == 200 and stored.content.startswith(b"%PDF")


def test_html_disguised_as_xls_is_415(client, settings):
    response = client.post("/api/documents", files={"file": ("a.xls", b"<html><table></table></html>", "x")})
    assert response.status_code == 415 and "web page" in response.json()["detail"]
    assert list(settings.storage_dir.iterdir()) == []


# ---- examples -------------------------------------------------------------------------------------

EXPECTED_EXAMPLES = [
    ("pdf_file_1.pdf", "Example PDF 1", "PDF", None),
    ("pdf_file_2.pdf", "Example PDF 2", "PDF", None),
    ("msword_example.docx", "MS Word (*.docx) example", "Office text", "libreoffice"),
    ("openoffice_example.odt", "OpenOffice/LibreOffice (*.odt) example", "Office text", "libreoffice"),
    ("rtf_example.rtf", "Rich Text Format (*.rtf) example", "Office text", "libreoffice"),
    ("openoffice_single_sheet.ods", "LibreOffice (*.ods) example (1 sheet)", "Spreadsheet", None),
    ("excel_multi_sheet.xlsx", "MS Excel (*.xlsx) example (multiple sheets)", "Spreadsheet", None),
    ("example_txt.txt", "Simple text file (*.txt)", "Text", None),
    ("example_tab_delimited.tsv", "Tab delimited text file (*.tsv)", "Text", None),
    ("example_comma_delimited.csv", "Comma delimited text file (*.csv)", "Text", None),
    ("wp707_dna_damage_response.png", "Example image 1: DNA damage response pathway (WikiPathways WP707)", "Image", "ocr"),
    ("wp179_cell_cycle.jpg", "Example image 2: Cell cycle pathway (WikiPathways WP179)", "Image", "ocr"),
    ("wp45_g1_to_s_cell_cycle_control.png", "Example image 3: G1 to S cell cycle control (WikiPathways WP45)", "Image", "ocr"),
]


def test_examples_catalog(client):
    items = client.get("/api/examples").json()
    assert [(i["file"], i["label"], i["group"], i["needs"]) for i in items] == EXPECTED_EXAMPLES
    for item in items:
        assert set(item) == {"file", "label", "group", "sizeBytes", "needs", "available", "downloadUrl"}
        assert item["downloadUrl"] == f"/api/examples/{item['file']}"
        assert item["sizeBytes"] == (EXAMPLES / item["file"]).stat().st_size
        assert item["available"] == (item["needs"] is None)  # no converters in the test settings


def test_examples_availability_follows_converters(tmp_path):
    converters = Converters(soffice="/usr/bin/soffice", gs=None, rapidocr=False)
    with TestClient(create_app(make_settings(tmp_path, converters=converters))) as c:
        available = {i["file"]: i["available"] for i in c.get("/api/examples").json()}
    assert available["msword_example.docx"] and available["rtf_example.rtf"]
    assert not available["wp707_dna_damage_response.png"]


def test_examples_missing_files_are_not_listed(tmp_path):
    examples = tmp_path / "ex"
    examples.mkdir()
    (examples / "example_txt.txt").write_text("TP53")
    (examples / "secret.txt").write_text("not in the catalog")
    with TestClient(create_app(make_settings(tmp_path, examples_dir=examples))) as c:
        assert [i["file"] for i in c.get("/api/examples").json()] == ["example_txt.txt"]
        assert c.get("/api/examples/secret.txt").status_code == 404
        assert c.get("/api/examples/pdf_file_1.pdf").status_code == 404  # catalogued but absent
        assert c.post("/api/examples/secret.txt/load").status_code == 404


@pytest.mark.parametrize(
    "file,media",
    [
        ("excel_multi_sheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        ("pdf_file_1.pdf", "application/pdf"),
        ("example_comma_delimited.csv", "text/csv; charset=utf-8"),
        ("wp45_g1_to_s_cell_cycle_control.png", "image/png"),
        ("rtf_example.rtf", "application/rtf"),
    ],
)
def test_example_download(client, file, media):
    response = client.get(f"/api/examples/{file}")
    assert response.status_code == 200
    assert response.content == (EXAMPLES / file).read_bytes()
    assert response.headers["content-type"] == media
    assert response.headers["content-disposition"].startswith("attachment;")
    assert file in response.headers["content-disposition"]
    assert response.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize(
    "path",
    [
        "/api/examples/..%2Fbackend%2Fpyproject.toml",
        "/api/examples/%2E%2E%2F%2E%2E%2Fetc%2Fpasswd",
        "/api/examples/../README.md",
        "/api/examples/..",
        "/api/examples/pyproject.toml",
        "/api/examples/EXAMPLE_TXT.TXT",
        "/api/examples/example_txt.txt%00.pdf",
        "/api/examples/%2Fetc%2Fpasswd",
    ],
)
def test_example_traversal_is_refused(client, path):
    response = client.get(path)
    assert response.status_code in (404, 405)
    assert b"root:" not in response.content and b"[project]" not in response.content
    assert client.post(path + "/load").status_code in (404, 405)


def test_load_examples(client, settings):
    sheet = client.post("/api/examples/excel_multi_sheet.xlsx/load")
    assert sheet.status_code == 201, sheet.text
    info = sheet.json()
    assert info["name"] == "excel_multi_sheet.xlsx" and info["sourceFormat"] == "table"
    assert len(info["sections"]) == 4
    assert info["sizeBytes"] == (EXAMPLES / "excel_multi_sheet.xlsx").stat().st_size
    assert client.get(info["pdfUrl"]).content.startswith(b"%PDF")
    assert (settings.storage_dir / info["id"] / "original.xlsx").read_bytes() == (EXAMPLES / "excel_multi_sheet.xlsx").read_bytes()

    ods = client.post("/api/examples/openoffice_single_sheet.ods/load").json()
    assert [s["name"] for s in ods["sections"]] == ["Φύλλο1"]
    pdf = client.post("/api/examples/pdf_file_2.pdf/load").json()
    assert pdf["sourceFormat"] == "pdf" and "sections" not in pdf
    for name in ("example_txt.txt", "example_tab_delimited.tsv", "example_comma_delimited.csv"):
        assert client.post(f"/api/examples/{name}/load").status_code == 201


def test_load_example_needing_missing_converter_is_503(client, settings):
    before = set(settings.storage_dir.iterdir()) if settings.storage_dir.exists() else set()
    response = client.post("/api/examples/msword_example.docx/load")
    assert response.status_code == 503 and "LibreOffice" in response.json()["detail"]
    assert client.post("/api/examples/wp707_dna_damage_response.png/load").status_code == 503
    assert set(settings.storage_dir.iterdir()) == before


# ---- limits ---------------------------------------------------------------------------------------


def test_storage_quota_is_507(tmp_path):
    settings = make_settings(tmp_path, max_storage_mb=1)
    filler = settings.storage_dir / ("c" * 32)
    filler.mkdir(parents=True)
    (filler / "document.pdf").write_bytes(b"0" * (1024 * 1024 + 1))
    with TestClient(create_app(settings)) as c:
        upload = c.post("/api/documents", files={"file": ("a.txt", b"TP53", "text/plain")})
        assert upload.status_code == 507 and "storage" in upload.json()["detail"]
        assert c.post("/api/documents/text", json={"text": "TP53"}).status_code == 507
        assert c.post("/api/examples/example_txt.txt/load").status_code == 507
        assert sorted(p.name for p in settings.storage_dir.iterdir()) == ["c" * 32]
        (filler / "document.pdf").unlink()
        c.app.state.store.forget_usage()
        assert c.post("/api/documents/text", json={"text": "TP53"}).status_code == 201


def test_storage_quota_counts_the_converted_document(tmp_path):
    settings = make_settings(tmp_path, max_storage_mb=1)
    filler = settings.storage_dir / ("c" * 32)
    filler.mkdir(parents=True)
    (filler / "document.pdf").write_bytes(b"0" * (1024 * 1024 - 60 * 1024))
    with TestClient(create_app(settings)) as c:
        # 51 KB of text fits before conversion; with its PDF the storage is over the quota.
        response = c.post("/api/documents/text", json={"text": "TP53 binds MDM2. " * 3000})
        assert response.status_code == 507
        assert sorted(p.name for p in settings.storage_dir.iterdir()) == ["c" * 32]


@pytest.mark.parametrize("chunked", [False, True])
def test_json_body_limit(tmp_path, monkeypatch, chunked):
    monkeypatch.setitem(main_module.BODY_LIMITS, "/api/resolve", (200, "Too many identifiers."))
    with TestClient(create_app(make_settings(tmp_path))) as c, mock_upstream(assert_all_called=False) as mock:
        route = mock.post(f"{STRING}/api/json/get_string_ids").mock(return_value=httpx.Response(200, json=[]))
        body = json.dumps({"taxid": 9606, "ids": [f"ENSP{i:011d}" for i in range(50)]}).encode()
        content = iter([body[:100], body[100:]]) if chunked else body
        response = c.post("/api/resolve", content=content, headers={"content-type": "application/json"})
        assert response.status_code == 413 and response.json() == {"detail": "Too many identifiers."}
        small = c.post("/api/resolve", json={"taxid": 9606, "ids": ["ENSP1"]})
        assert small.status_code == 200
        assert route.call_count == 1


def test_annotate_body_limit_rejects_before_parsing(tmp_path, monkeypatch):
    monkeypatch.setitem(main_module.BODY_LIMITS, "/api/annotate", (1000, "The document is too long to annotate."))
    with TestClient(create_app(make_settings(tmp_path))) as c:
        response = c.post("/api/annotate", content=b"[" * 5000, headers={"content-type": "application/json"})
    assert response.status_code == 413


def test_resolve_skips_malformed_ids_and_caps_count(client):
    with mock_upstream() as mock:
        route = mock.post(f"{STRING}/api/json/get_string_ids").mock(return_value=httpx.Response(200, json=[]))
        response = client.post(
            "/api/resolve",
            json={"taxid": 9606, "ids": ["ENSP00000269305", "bad id", "x\r9606.ENSP2", "a" * 65, "", "AT1G01010.1"]},
        )
        sent = dict(httpx.QueryParams(route.calls[0].request.content.decode()))
    assert response.status_code == 200
    assert sent["identifiers"] == "9606.ENSP00000269305\r9606.AT1G01010.1"
    too_many = client.post("/api/resolve", json={"taxid": 9606, "ids": [f"ENSP{i}" for i in range(2001)]})
    assert too_many.status_code == 422


def test_resolve_deadline_returns_what_it_has(client):
    import asyncio

    async def slow(request):
        await asyncio.sleep(5)
        return httpx.Response(200, json=[])

    client.app.state.resolver.deadline_s = 0.3
    started = time.monotonic()
    with mock_upstream(assert_all_called=False) as mock:
        mock.post(f"{STRING}/api/json/get_string_ids").mock(side_effect=slow)
        response = client.post("/api/resolve", json={"taxid": 9606, "ids": ["ENSP00000269305"]})
    assert response.status_code == 200 and response.json() == {"proteins": {}}
    assert time.monotonic() - started < 3


@pytest.mark.parametrize(
    "link",
    ["javascript:alert(1)", "https://evil.test/w/abc", "//evil.test/w/abc", "data:text/html,hi", "ftp://flame.test/w/1"],
)
def test_flame_link_must_be_http_on_flame_host(client, link):
    with mock_upstream() as mock:
        mock.post(f"{FLAME}/api/legacy").mock(return_value=httpx.Response(201, json={**FLAME_OK, "url": link}))
        response = client.post("/api/flame", json={"organism": 9606, "lists": [{"name": "a", "genes": ["TP53"]}]})
    assert response.status_code == 502
    assert "unexpected workspace link" in response.json()["detail"]


def test_flame_public_url_host_is_allowed(tmp_path):
    settings = make_settings(tmp_path, flame_url="http://flame-internal:8000", flame_public_url="https://flame.example.org")
    with TestClient(create_app(settings)) as c, mock_upstream() as mock:
        mock.post("http://flame-internal:8000/api/legacy").mock(
            return_value=httpx.Response(201, json={**FLAME_OK, "url": "https://flame.example.org/w/abc"})
        )
        body = c.post("/api/flame", json={"organism": 9606, "lists": [{"name": "a", "genes": ["TP53"]}]}).json()
    assert body["url"] == "https://flame.example.org/w/abc"


def test_workspace_link_accepts_www_variant_of_flame_host():
    # flame-enrich.org returns links on www.flame-enrich.org (seen live on 2026-12-01).
    from onthefly.flame import FlameError, workspace_link

    assert workspace_link("https://flame-enrich.org", "https://www.flame-enrich.org/w/abc") == "https://www.flame-enrich.org/w/abc"
    assert workspace_link("https://www.flame-enrich.org", "https://flame-enrich.org/w/abc") == "https://flame-enrich.org/w/abc"
    import pytest as _pytest

    with _pytest.raises(FlameError):
        workspace_link("https://flame-enrich.org", "https://evil.example/w/abc")
    with _pytest.raises(FlameError):
        workspace_link("https://flame-enrich.org", "https://www.evil-flame-enrich.org/w/abc")


def test_large_office_documents_and_spreadsheets_are_refused(tmp_path):
    from fastapi.testclient import TestClient

    from onthefly.main import create_app

    from .conftest import make_settings

    settings = make_settings(tmp_path, max_office_mb=1, max_spreadsheet_mb=1)
    with TestClient(create_app(settings)) as c:
        cfg = c.get("/api/config").json()
        assert cfg["maxOfficeMB"] == 1 and cfg["maxSpreadsheetMB"] == 1
        assert cfg["convertTimeoutS"] == 120 and cfg["annotateTimeoutS"] == 120
        big = b"PK\x03\x04" + b"x" * (1024 * 1024 + 10)
        r = c.post("/api/documents", files={"file": ("big.docx", big, "application/octet-stream")})
        assert r.status_code == 413 and "save it as pdf" in r.json()["detail"].lower()
        r = c.post("/api/documents", files={"file": ("big.xlsx", big, "application/octet-stream")})
        assert r.status_code == 413 and "spreadsheets are limited to 1 MB" in r.json()["detail"]
        # other formats keep the general limit
        r = c.post("/api/documents", files={"file": ("big.txt", b"TP53 " * 220_000, "text/plain")})
        assert r.status_code == 201
        assert [p.name for p in settings.storage_dir.iterdir()] != []
