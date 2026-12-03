"""PubMed / PMC searches through NCBI E-utilities."""

from __future__ import annotations

import httpx

from .conftest import make_settings, mock_upstream

EU = "https://eutils.test/entrez/eutils"


def _client(tmp_path):
    from fastapi.testclient import TestClient

    from onthefly.main import create_app

    return TestClient(create_app(make_settings(tmp_path, entrez_url=EU)))


def test_pubmed_search_with_summaries(tmp_path):
    summary = {
        "result": {
            "uids": ["28630039", "1"],
            "28630039": {
                "uid": "28630039", "title": "Low-level <i>internalization</i> of cystatin E/M.", "fulljournalname": "J Biol Chem",
                "pubdate": "2017 Sep 1", "authors": [{"name": "Wallin H", "authtype": "Author"}, {"name": "A B", "authtype": "Author"},
                                                     {"name": "C D", "authtype": "Author"}, {"name": "E F", "authtype": "Author"}],
                "articleids": [{"idtype": "pubmed", "value": "28630039"}, {"idtype": "pmc", "value": "PMC5582836"}, {"idtype": "doi", "value": "10.1/x"}],
            },
            "1": {"uid": "1", "error": "cannot get document summary"},
        }
    }
    with _client(tmp_path) as c, mock_upstream() as mock:
        es = mock.get(f"{EU}/esearch.fcgi").mock(
            return_value=httpx.Response(200, json={"esearchresult": {"count": "2", "idlist": ["28630039", "1"], "querytranslation": "x"}})
        )
        mock.get(f"{EU}/esummary.fcgi").mock(return_value=httpx.Response(200, json=summary))
        r = c.post("/api/literature/search", json={"db": "pubmed", "term": "cystatin[ti]", "start": 10})
    assert r.status_code == 200, r.text
    body = r.json()
    assert es.calls[0].request.url.params["retstart"] == "10" and es.calls[0].request.url.params["db"] == "pubmed"
    assert body["count"] == 2 and len(body["results"]) == 1
    a = body["results"][0]
    assert a == {"id": "PMC5582836", "pmid": "28630039", "pmcid": "PMC5582836", "doi": "10.1/x", "title": "Low-level internalization of cystatin E/M.",
                 "authors": "Wallin H, A B, C D et al.", "journal": "J Biol Chem", "year": "2017"}


def test_search_errors(tmp_path):
    with _client(tmp_path) as c, mock_upstream() as mock:
        assert c.post("/api/literature/search", json={"db": "nucleotide", "term": "x"}).status_code == 422
        mock.get(f"{EU}/esearch.fcgi").mock(return_value=httpx.Response(200, json={"esearchresult": {"ERROR": "Invalid query"}}))
        r = c.post("/api/literature/search", json={"db": "pmc", "term": "((("})
        assert r.status_code == 422 and "Invalid query" in r.json()["detail"]
