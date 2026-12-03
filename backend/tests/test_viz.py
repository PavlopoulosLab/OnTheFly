"""Sending co-occurrence networks to NORMA and Arena3Dweb."""

from __future__ import annotations

import json

import httpx
import pytest

from onthefly.viz import arena_payload, norma_payload, validate

from .conftest import make_settings, mock_upstream

NORMA = "https://norma.test"
ARENA = "https://arena.test"
NODES = [
    {"name": "TP53", "group": "Genes/proteins", "color": "#FB8072", "mentions": 12},
    {"name": "MDM2\t", "group": "Genes/proteins", "color": "bad", "mentions": 5},
    {"name": "breast cancer", "group": "Diseases & phenotypes", "color": "#80B1D3", "mentions": 4},
]
EDGES = [{"source": "TP53", "target": "MDM2", "weight": 3}, {"source": "TP53", "target": "breast cancer", "weight": 2}]


def test_payloads_use_entity_types_as_groups_and_layers():
    nodes, edges = validate(NODES, EDGES)
    assert nodes[1] == {"name": "MDM2", "group": "Genes/proteins", "color": "#9aa5b1", "mentions": 5}
    n = norma_payload("Paper", nodes, edges)
    assert [g["name"] for g in n["groups"]] == ["Genes/proteins", "Diseases & phenotypes"]
    assert n["groups"][0]["members"] == ["TP53", "MDM2"]
    assert n["settings"]["showGroupHulls"] is True
    a = arena_payload(nodes, edges)
    assert a["edges"][1] == {"source": "TP53", "target": "breast cancer", "source_layer": "Genes/proteins",
                             "target_layer": "Diseases & phenotypes", "weight": 2.0, "channel": "co-occurrence"}
    assert {x["layer"] for x in a["nodes"]} == {"Genes/proteins", "Diseases & phenotypes"}


def test_empty_networks_are_refused():
    from onthefly.viz import VizError

    with pytest.raises(VizError):
        validate(NODES, [])


def _client(tmp_path):
    from fastapi.testclient import TestClient

    from onthefly.main import create_app

    return TestClient(create_app(make_settings(tmp_path, norma_url=NORMA, arena3d_url=ARENA)))


def test_send_to_norma_and_arena(tmp_path):
    body = {"name": "Paper", "nodes": NODES, "edges": EDGES}
    with _client(tmp_path) as c, mock_upstream() as mock:
        n = mock.post(f"{NORMA}/api/external").mock(return_value=httpx.Response(200, json={"url": f"{NORMA}/norma.html?session=x"}))
        a = mock.post(f"{ARENA}/api/open").mock(return_value=httpx.Response(200, json={"url": f"{ARENA}/?session=y"}))
        r1 = c.post("/api/network/send", json={**body, "tool": "norma"})
        r2 = c.post("/api/network/send", json={**body, "tool": "arena3d"})
    assert r1.json() == {"tool": "norma", "url": f"{NORMA}/norma.html?session=x"}
    assert r2.json() == {"tool": "arena3d", "url": f"{ARENA}/?session=y"}
    assert json.loads(n.calls[0].request.content)["groups"][1]["name"] == "Diseases & phenotypes"
    assert json.loads(a.calls[0].request.content)["edges"][0]["source_layer"] == "Genes/proteins"


def test_foreign_links_and_errors_are_refused(tmp_path):
    body = {"tool": "norma", "nodes": NODES, "edges": EDGES}
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.post(f"{NORMA}/api/external").mock(return_value=httpx.Response(200, json={"url": "https://evil.example/x"}))
        assert c.post("/api/network/send", json=body).status_code == 502
    with _client(tmp_path) as c, mock_upstream() as mock:
        mock.post(f"{NORMA}/api/external").mock(return_value=httpx.Response(413, json={"error": "too big"}))
        r = c.post("/api/network/send", json=body)
        assert r.status_code == 502 and "too big" in r.json()["detail"]
    with _client(tmp_path) as c:
        assert c.post("/api/network/send", json={**body, "tool": "other"}).status_code == 422
