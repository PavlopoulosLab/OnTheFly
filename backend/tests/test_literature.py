"""Articles from Europe PMC: identifiers, JATS full text, abstract fallback and the API endpoint."""

from __future__ import annotations

import httpx
import pytest

from onthefly.literature import LiteratureError, article_name, jats_to_text, parse_identifier, search_query

from .conftest import make_settings, mock_upstream

EPMC = "https://epmc.test/rest"

JATS = b"""<?xml version="1.0"?>
<article><front><article-meta>
  <title-group><article-title>TP53 and BRCA1 in DNA repair</article-title></title-group>
  <abstract><p>We studied <italic>TP53</italic> and BRCA1.</p></abstract>
</article-meta></front>
<body>
  <sec><title>Introduction</title><p>DNA repair needs BRCA1 and RAD51.</p>
    <sec><title>Background</title><p>MDM2 binds TP53.</p></sec>
    <fig><label>Figure 1</label><caption><p>ATM signalling.</p></caption></fig>
  </sec>
</body>
<back><ref-list><ref><mixed-citation>Not this text.</mixed-citation></ref></ref-list></back>
</article>"""

RECORD = {
    "pmid": "123",
    "pmcid": "PMC999",
    "doi": "10.1/x",
    "title": "TP53 and BRCA1 in DNA repair.",
    "authorString": "Smith J, Doe A.",
    "journalInfo": {"journal": {"title": "J Test"}, "yearOfPublication": 2020},
    "isOpenAccess": "Y",
    "abstractText": "We studied <i>TP53</i> and BRCA1.",
}


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("28630039", ("pmid", "28630039")),
        ("PMID: 28630039", ("pmid", "28630039")),
        ("pmc5476803", ("pmcid", "PMC5476803")),
        ("10.1038/ncomms15794", ("doi", "10.1038/ncomms15794")),
        ("doi:10.1038/ncomms15794.", ("doi", "10.1038/ncomms15794")),
        ("https://pubmed.ncbi.nlm.nih.gov/28630039/", ("pmid", "28630039")),
        ("https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5476803/", ("pmcid", "PMC5476803")),
        ("https://doi.org/10.1016/j.cell.2011.02.013", ("doi", "10.1016/j.cell.2011.02.013")),
    ],
)
def test_identifiers(raw, expected):
    assert parse_identifier(raw) == expected


@pytest.mark.parametrize("raw", ["", "hello", "x" * 400, "http://evil.example/123"])
def test_bad_identifiers(raw):
    with pytest.raises(LiteratureError) as err:
        parse_identifier(raw)
    assert err.value.status == 422


def test_search_queries_quote_dois():
    assert search_query("pmid", "1") == "EXT_ID:1 AND SRC:MED"
    assert search_query("doi", '10.1/"x') == 'DOI:"10.1/x"'


def test_jats_to_text_keeps_sections_and_captions_but_not_references():
    title, text = jats_to_text(JATS)
    assert title == "TP53 and BRCA1 in DNA repair"
    assert "ABSTRACT\n\nWe studied TP53 and BRCA1." in text
    assert "INTRODUCTION" in text and "## Background" in text and "MDM2 binds TP53." in text
    assert "[Figure 1] ATM signalling." in text
    assert "Not this text" not in text


def test_article_names():
    assert article_name(RECORD) == "Smith 2020 – TP53 and BRCA1 in DNA repair (PMC999)"
    assert "/" not in article_name({**RECORD, "title": "p53/MDM2 loop"})


def _client(tmp_path):
    from fastapi.testclient import TestClient

    from onthefly.main import create_app

    return TestClient(create_app(make_settings(tmp_path, europepmc_url=EPMC)))


def test_full_text_document(tmp_path):
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.get(f"{EPMC}/search").mock(return_value=httpx.Response(200, json={"resultList": {"result": [RECORD]}}))
        long_jats = JATS.replace(b"<p>MDM2 binds TP53.</p>", b"<p>" + b"MDM2 binds TP53 and ATM. " * 20 + b"</p>")
        mock.get(f"{EPMC}/PMC999/fullTextXML").mock(return_value=httpx.Response(200, content=long_jats))
        r = c.post("/api/documents/literature", json={"id": "PMC999"})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["name"] == "Smith 2020 – TP53 and BRCA1 in DNA repair (PMC999)"
    assert body["sourceFormat"] == "text"


def test_abstract_when_full_text_unavailable(tmp_path):
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.get(f"{EPMC}/search").mock(return_value=httpx.Response(200, json={"resultList": {"result": [RECORD]}}))
        mock.get(f"{EPMC}/PMC999/fullTextXML").mock(return_value=httpx.Response(503))
        r = c.post("/api/documents/literature", json={"id": "123"})
    assert r.status_code == 201, r.text
    assert any("could not deliver the full text right now (HTTP 503)" in w for w in r.json()["warnings"])


def test_not_found_and_bad_ids(tmp_path):
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.get(f"{EPMC}/search").mock(return_value=httpx.Response(200, json={"resultList": {"result": []}}))
        assert c.post("/api/documents/literature", json={"id": "999999"}).status_code == 404
        assert c.post("/api/documents/literature", json={"id": "nonsense"}).status_code == 422


def test_preview_before_adding(tmp_path):
    with _client(tmp_path) as c, mock_upstream() as mock:
        route = mock.get(f"{EPMC}/search").mock(return_value=httpx.Response(200, json={"resultList": {"result": [RECORD]}}))
        r = c.post("/api/literature/preview", json={"id": "PMC999"})
        assert r.status_code == 200, r.text
        a = r.json()
        assert (a["id"], a["pmid"], a["title"], a["journal"], a["year"]) == ("PMC999", "123", "TP53 and BRCA1 in DNA repair.", "J Test", "2020")
        assert a["abstract"] == "We studied TP53 and BRCA1." and a["openAccess"] is True
        assert route.calls[0].request.url.params["query"] == "PMCID:PMC999"
        mock.get(f"{EPMC}/search").mock(return_value=httpx.Response(200, json={"resultList": {"result": []}}))
        assert c.post("/api/literature/preview", json={"id": "PMC1"}).status_code == 404
        assert c.post("/api/literature/preview", json={"id": "TP53 cancer"}).status_code == 422
