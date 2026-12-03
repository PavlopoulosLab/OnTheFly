"""Known associations: STRING for gene–gene, JensenLab for gene–disease/tissue and chemicals."""

from __future__ import annotations

import httpx

from onthefly import known

from .conftest import STRING, make_settings, mock_upstream

JENSEN = "https://jensen.test"


def _client(tmp_path):
    from fastapi.testclient import TestClient

    from onthefly.main import create_app

    return TestClient(create_app(make_settings(tmp_path, jensenlab_api_url=JENSEN)))


def test_known_and_new_links(tmp_path):
    known._cache.clear()
    pairs = [
        {"a": {"type": 9606, "id": "ENSP1"}, "b": {"type": 9606, "id": "ENSP2"}},  # in STRING
        {"a": {"type": 9606, "id": "ENSP1"}, "b": {"type": 9606, "id": "ENSP3"}},  # not in STRING
        {"a": {"type": 9606, "id": "ENSP1"}, "b": {"type": -26, "id": "DOID:1612"}},  # in DISEASES
        {"a": {"type": -26, "id": "DOID:1612"}, "b": {"type": -25, "id": "BTO:1"}},  # not checkable
    ]
    string_rows = [{"stringId_A": "9606.ENSP1", "stringId_B": "9606.ENSP2", "score": 0.9}]
    disease = [{"DOID:1612": {"name": "Breast cancer", "source": "MedlinePlus", "evidence": "CURATED", "score": 5.0, "url": "u"}}, False]
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.post(f"{STRING}/api/json/network").mock(return_value=httpx.Response(200, json=string_rows))
        mock.get(f"{JENSEN}/Knowledge").mock(return_value=httpx.Response(200, text=__import__("json").dumps(disease)))
        mock.get(f"{JENSEN}/Experiments").mock(return_value=httpx.Response(200, json=[{}, False]))
        r = c.post("/api/network/known", json={"taxid": 9606, "pairs": pairs})
    assert r.status_code == 200, r.text
    res = r.json()["results"]
    assert [(x["checked"], x["known"]) for x in res] == [(True, True), (True, False), (True, True), (False, False)]
    assert res[0]["sources"][0]["db"] == "STRING"
    assert res[2]["sources"][0] == {"db": "DISEASES", "channel": "Knowledge", "score": 5.0, "evidence": "CURATED",
                                    "source": "MedlinePlus", "url": "u"}


def test_jensen_control_characters_are_tolerated(tmp_path):
    known._cache.clear()
    pairs = [{"a": {"type": 9606, "id": "ENSP1"}, "b": {"type": -25, "id": "BTO:1"}}]
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.get(f"{JENSEN}/Knowledge").mock(return_value=httpx.Response(200, text='[{"BTO:1":{"name":"a\tb","score":4.0}},false]'))
        mock.get(f"{JENSEN}/Experiments").mock(return_value=httpx.Response(200, text="[{},false]"))
        res = c.post("/api/network/known", json={"taxid": 9606, "pairs": pairs}).json()["results"]
    assert res[0]["known"] is True


def test_upstream_errors_are_not_cached_or_reported_as_new(tmp_path):
    known._cache.clear()
    pairs = [{"a": {"type": 9606, "id": "ENSP1"}, "b": {"type": -26, "id": "DOID:1"}}]
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.get(f"{JENSEN}/Knowledge").mock(return_value=httpx.Response(503))
        mock.get(f"{JENSEN}/Experiments").mock(return_value=httpx.Response(200, text="[{},false]"))
        body = c.post("/api/network/known", json={"taxid": 9606, "pairs": pairs}).json()
    # Knowledge failed: the pair is not "possibly new", a note says so, and the failure is not cached
    assert body["results"][0] == {"checked": False, "known": False, "sources": []}
    assert body["notes"]
    assert not any(k[1] == "Knowledge" for k in known._cache)
