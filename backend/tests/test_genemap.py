"""Gene id mapping and orthologs through g:Profiler."""

from __future__ import annotations

import json

import httpx

from onthefly import genemap

from .conftest import make_settings, mock_upstream

GP = "https://gprofiler.test"
ORGANISMS = [{"id": "hsapiens", "taxonomy_id": "9606"}, {"id": "mmusculus", "taxonomy_id": "10090"}]


def _client(tmp_path):
    from fastapi.testclient import TestClient

    from onthefly.main import create_app

    return TestClient(create_app(make_settings(tmp_path, gprofiler_url=GP)))


def _convert(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    assert body["organism"] == "hsapiens"
    assert body["query"] == ["ENSP1", "ENSP2"]  # the taxid prefix is removed
    values = {"ENTREZGENE_ACC": "7157", "UNIPROTSWISSPROT_ACC": "P04637", "HGNC_ACC": "HGNC:11998", "ENTREZGENE": "TP53"}
    return httpx.Response(200, json={"result": [
        {"incoming": "ENSP1", "converted": values[body["target"]], "description": "tumor protein p53 [Source:HGNC]"},
        {"incoming": "ENSP2", "converted": "None", "description": None},
    ]})


def test_map_and_orthologs(tmp_path):
    genemap._organisms = None
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.get(f"{GP}/api/util/organisms_list/").mock(return_value=httpx.Response(200, json=ORGANISMS))
        mock.post(f"{GP}/api/convert/convert/").mock(side_effect=_convert)
        mock.post(f"{GP}/api/orth/orth/").mock(return_value=httpx.Response(200, json={"result": [
            {"incoming": "ENSP1", "converted": "ENSG1", "ortholog_ensg": "ENSMUSG1", "name": "Trp53"},
            {"incoming": "ENSP2", "converted": "None", "ortholog_ensg": "N/A", "name": "N/A"},
        ]}))
        r = c.post("/api/genes/map", json={"taxid": 9606, "ids": ["9606.ENSP1", "ENSP2"], "ortholog_taxid": 10090})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["organism"] == "hsapiens" and out["ortholog_organism"] == "mmusculus"
    assert out["genes"]["ENSP1"] == {"entrez": ["7157"], "uniprot": ["P04637"], "hgnc": ["HGNC:11998"], "symbol": "TP53",
                                     "description": "tumor protein p53", "orthologs": [{"gene": "ENSMUSG1", "symbol": "Trp53"}]}
    assert out["genes"]["ENSP2"]["entrez"] == [] and out["genes"]["ENSP2"]["orthologs"] == []


def test_unsupported_organism_and_upstream_errors(tmp_path):
    genemap._organisms = None
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.get(f"{GP}/api/util/organisms_list/").mock(return_value=httpx.Response(200, json=ORGANISMS))
        r = c.post("/api/genes/map", json={"taxid": 4, "ids": ["X"]})
        assert r.status_code == 422 and "taxonomy id 4" in r.json()["detail"]
        mock.post(f"{GP}/api/convert/convert/").mock(return_value=httpx.Response(500))
        r = c.post("/api/genes/map", json={"taxid": 9606, "ids": ["X"]})
        assert r.status_code == 502
