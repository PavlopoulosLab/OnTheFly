"""Annotated PDF download: highlights written as PDF /Highlight annotations."""

from __future__ import annotations

import io

from pypdf import PdfReader


def test_annotated_pdf_has_highlights(client):
    doc = client.post("/api/documents/text", json={"text": "TP53 and aspirin"}).json()
    quad = [72, 720, 100, 720, 72, 708, 100, 708]
    body = {
        "annotations": [
            {"page": 0, "quads": [quad], "color": "#FB8072", "title": "Gene / protein", "contents": "TP53 · ENSP00000269305"},
            {"page": 99, "quads": [quad]},  # no such page: skipped
            {"page": 0, "quads": [[1, 2, 3]]},  # malformed: skipped
        ]
    }
    r = client.post(f"/api/documents/{doc['id']}/annotated-pdf", json=body)
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/pdf"
    assert "attachment" in r.headers["content-disposition"]
    annots = PdfReader(io.BytesIO(r.content)).pages[0]["/Annots"]
    assert len(annots) == 1
    a = annots[0].get_object()
    assert a["/Subtype"] == "/Highlight"
    assert a["/Contents"] == "TP53 · ENSP00000269305"
    assert [round(float(v)) for v in a["/QuadPoints"]] == quad
    assert [round(float(c), 2) for c in a["/C"]] == [0.98, 0.5, 0.45]


def test_annotated_pdf_errors(client):
    assert client.post("/api/documents/nope/annotated-pdf", json={"annotations": []}).status_code == 404
    doc = client.post("/api/documents/text", json={"text": "TP53"}).json()
    r = client.post(f"/api/documents/{doc['id']}/annotated-pdf", content=b"{not json", headers={"Content-Type": "application/json"})
    assert r.status_code == 422


def test_owner_password_pdf_is_annotated(tmp_path):
    import json

    from pypdf import PdfWriter

    from onthefly.pdf_annotate import annotate_pdf

    w = PdfWriter()
    w.add_blank_page(612, 792)
    w.encrypt(user_password="", owner_password="owner")  # permissions only, opens without a password
    src = tmp_path / "in.pdf"
    with src.open("wb") as f:
        w.write(f)
    spec = tmp_path / "spec.json"
    spec.write_text(json.dumps({"annotations": [{"page": 0, "quads": [[72, 720, 100, 720, 72, 708, 100, 708]]}]}))
    out = tmp_path / "out.pdf"
    assert annotate_pdf(src, spec, out)["annotations"] == 1
    reader = PdfReader(str(out))
    assert not reader.is_encrypted
    assert len(reader.pages[0]["/Annots"]) == 1
