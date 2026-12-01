"""Tagger response parsing, offsets (UTF-16), chunking, retries and caching."""

from __future__ import annotations

import asyncio

import httpx
import pytest


from onthefly.config import USER_AGENT
from onthefly.tagger import (
    PAGE_SEPARATOR,
    Chunk,
    Segment,
    TaggerClient,
    TaggerError,
    entity_types_for,
    locate,
    pack_chunks,
    parse_entity,
    parse_gethtml,
    sanitize,
    split_chunks,
    utf16_converter,
)

from .conftest import TAGGER, fake_gethtml, mock_http, fake_tagger_handler, read_fixture, utf16_slice

ALL_CATEGORIES = [
    "protein", "chemical", "organism", "go_bp", "go_cc", "go_mf", "tissue", "disease",
    "environment", "apo", "fypo", "mpheno", "nbo", "mammalian_phenotype",
]  # fmt: skip

P53_KEY = "06543376e7415004562dd473f403abdd"
COX2_KEY = "8cd3f347e6556f1747bf58f4db4ca34c"


@pytest.fixture
def real():
    """A GetHTML response captured live from tagger.jensenlab.org, and the text that was sent."""
    return read_fixture("tagger_gethtml.html"), read_fixture("tagger_input.txt")


def client(**kw) -> TaggerClient:
    return TaggerClient(TAGGER, backoff_s=0, **kw)


# ---- parsing ----------------------------------------------------------------------------------


def test_parse_entity_splits_at_first_dot():
    assert parse_entity("9606.ENSP00000269305") == (9606, "ENSP00000269305")
    assert parse_entity("-1.CIDs00002244") == (-1, "CIDs00002244")
    assert parse_entity("-21.GO:0006915") == (-21, "GO:0006915")
    assert parse_entity("4932.YAL001C.1") == (4932, "YAL001C.1")
    assert parse_entity("nodot") is None
    assert parse_entity("x.y") is None


def test_real_response_offsets_are_exact(real):
    body, text = real
    result = parse_gethtml(body, text)
    assert result.dropped == 0
    surfaces = [text[s:e] for s, e, _ in result.matches]
    assert surfaces == [
        "p53", "TP53", "MDM2", "COX-2", "human", "breast cancer cells", "aspirin",
        "Apoptosis", "liver", "Mus musculus", "BRCA1", "nucleus",
    ]  # fmt: skip
    # Every match key is described in the entities block.
    assert all(k in result.entities for _, _, k in result.matches)


def test_real_response_synonyms_share_a_key(real):
    body, text = real
    result = parse_gethtml(body, text)
    keys = {text[s:e]: k for s, e, k in result.matches}
    assert keys["p53"] == keys["TP53"] == P53_KEY
    assert result.entities[P53_KEY] == [(9606, "ENSP00000269305")]


def test_real_response_ambiguous_keys(real):
    body, text = real
    result = parse_gethtml(body, text)
    keys = {text[s:e]: k for s, e, k in result.matches}
    assert keys["COX-2"] == COX2_KEY
    assert result.entities[COX2_KEY] == [(9606, "ENSP00000354876"), (9606, "ENSP00000356438")]
    assert result.entities[keys["Mus musculus"]] == [(-2, "10090"), (-2, "39442")]
    assert result.entities[keys["aspirin"]] == [(-1, "CIDs00002244")]
    assert result.entities[keys["Apoptosis"]] == [(-21, "GO:0006915"), (-21, "GO:0097194")]


def test_misaligned_response_is_realigned_or_dropped():
    text = "TP53  binds   p53 and aspirin."
    # A tagger that collapsed runs of spaces, and garbled one match's surface.
    body = fake_gethtml("TP53 binds p53 and aspirin.").replace(">aspirin<", ">aspirim<")
    result = parse_gethtml(body, text)
    assert [text[s:e] for s, e, _ in result.matches] == ["TP53", "p53"]
    assert result.dropped == 1


def test_unexpected_response_raises():
    with pytest.raises(TaggerError):
        parse_gethtml("<html><body>Service unavailable</body></html>", "TP53 here")


# ---- helpers ------------------------------------------------------------------------------------


def test_entity_types_for_categories():
    assert entity_types_for(9606, ALL_CATEGORIES) == [9606, -1, -2, -21, -22, -23, -25, -26, -27, -28, -29, -30, -31, -36]
    assert entity_types_for(10090, ["disease", "protein"]) == [10090, -26]


def test_utf16_converter_counts_astral_characters_twice():
    text = "a🧬b𝔸c"
    conv = utf16_converter(text)
    assert [conv(i) for i in range(len(text) + 1)] == [0, 1, 3, 4, 6, 7]
    assert utf16_converter("plain")(3) == 3


def test_split_chunks_cuts_at_whitespace():
    text = ("word " * 50 + "\n") * 20 + "x" * 300
    chunks = split_chunks(text, limit=200)
    assert "".join(piece for _, piece in chunks) == text
    for offset, piece in chunks:
        assert len(piece) <= 200
        assert text[offset : offset + len(piece)] == piece
    # All but the last (hard-cut) chunks end at whitespace.
    assert all(piece[-1].isspace() for _, piece in chunks[:-2])


# ---- client ---------------------------------------------------------------------------------------


def test_annotate_real_fixture_utf16_offsets(real):
    body, text = real
    with mock_http(assert_all_called=True) as mock:
        route = mock.post(f"{TAGGER}/GetHTML").mock(return_value=httpx.Response(200, text=body))
        result = asyncio.run(client().annotate(9606, ALL_CATEGORIES, [text]))
    sent = dict(httpx.QueryParams(route.calls[0].request.content.decode()))
    assert sent["entity_types"] == "9606 -1 -2 -21 -22 -23 -25 -26 -27 -28 -29 -30 -31 -36"
    assert sent["auto_detect"] == "0"
    assert "&lt;10 mM&gt;" in sent["document"] and "&amp;" in sent["document"]
    assert route.calls[0].request.headers["user-agent"] == USER_AGENT

    matches = result["pages"][0]["matches"]
    assert len(matches) == 12
    # The text contains an emoji (outside the BMP) before "liver": JavaScript offsets shift by one.
    for m in matches:
        assert utf16_slice(text, m["start"], m["end"]) in {
            "p53", "TP53", "MDM2", "COX-2", "human", "breast cancer cells", "aspirin",
            "Apoptosis", "liver", "Mus musculus", "BRCA1", "nucleus",
        }  # fmt: skip
    liver = next(m for m in matches if utf16_slice(text, m["start"], m["end"]) == "liver")
    assert liver["start"] == text.index("liver") + 1
    assert result["entities"][COX2_KEY] == [
        {"type": 9606, "id": "ENSP00000354876"},
        {"type": 9606, "id": "ENSP00000356438"},
    ]
    assert result["warnings"] == []
    assert [m["start"] for m in matches] == sorted(m["start"] for m in matches)


def test_annotate_chunked_page_shifts_offsets():
    # A long page with astral characters everywhere, split into many chunks.
    page = "".join(f"🧬 {i} TP53 and p53 with COX-2 treated by aspirin; " for i in range(40))
    tagger = client(chunk_chars=120)
    with mock_http() as mock:
        route = mock.post(f"{TAGGER}/GetHTML").mock(side_effect=fake_tagger_handler)
        result = asyncio.run(tagger.annotate(9606, ["protein", "chemical"], ["", page, "  \n"]))
    assert route.call_count > 10  # chunked
    assert result["pages"][0]["matches"] == [] and result["pages"][2]["matches"] == []
    matches = result["pages"][1]["matches"]
    assert len(matches) == 4 * 40
    expected = ["TP53", "p53", "COX-2", "aspirin"] * 40
    assert [utf16_slice(page, m["start"], m["end"]) for m in matches] == expected
    assert {m["key"] for m in matches} == {P53_KEY, COX2_KEY, "7480a58f25931f7355cc7213ce81f258"}


def test_annotate_drops_unrequested_types():
    with mock_http() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(side_effect=fake_tagger_handler)
        # Only chemicals requested; the fake tagger still returns proteins.
        result = asyncio.run(client().annotate(9606, ["chemical"], ["TP53 and aspirin"]))
    assert [m["key"] for m in result["pages"][0]["matches"]] == ["7480a58f25931f7355cc7213ce81f258"]
    assert list(result["entities"]) == ["7480a58f25931f7355cc7213ce81f258"]


def test_annotate_skips_empty_pages_and_categories():
    with mock_http(assert_all_called=False) as mock:
        route = mock.post(f"{TAGGER}/GetHTML")
        assert asyncio.run(client().annotate(9606, ["protein"], ["", " \n "]))["pages"] == [
            {"matches": []},
            {"matches": []},
        ]
        assert asyncio.run(client().annotate(9606, [], ["TP53"]))["pages"] == [{"matches": []}]
        assert route.call_count == 0


def test_annotate_retries_transient_errors_and_caches():
    tagger = client()
    responses = [httpx.Response(503), httpx.ConnectError("boom"), httpx.Response(200, text=fake_gethtml("TP53"))]
    with mock_http() as mock:
        route = mock.post(f"{TAGGER}/GetHTML").mock(side_effect=responses)
        first = asyncio.run(tagger.annotate(9606, ["protein"], ["TP53"]))
        second = asyncio.run(tagger.annotate(9606, ["protein"], ["TP53"]))
    assert route.call_count == 3  # the second call was served from the cache
    assert first == second
    assert first["pages"][0]["matches"] == [{"start": 0, "end": 4, "key": P53_KEY}]


def test_annotate_all_pages_failing_raises():
    with mock_http() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(return_value=httpx.Response(503))
        with pytest.raises(TaggerError, match="HTTP 503"):
            asyncio.run(client().annotate(9606, ["protein"], ["TP53", "p53"]))


def test_annotate_partial_failure_warns():
    def handler(request: httpx.Request) -> httpx.Response:
        form = dict(httpx.QueryParams(request.content.decode()))
        if "fail" in form["document"]:
            return httpx.Response(403, text="Forbidden")
        return httpx.Response(200, text=fake_gethtml(form["document"]))

    with mock_http() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(side_effect=handler)
        # chunk_chars=10: the two pages are too long to be packed into one request.
        result = asyncio.run(client(chunk_chars=10).annotate(9606, ["protein"], ["TP53", "fail p53"]))
    assert len(result["pages"][0]["matches"]) == 1
    assert result["pages"][1]["matches"] == []
    assert result["warnings"] == ["Page 2 could not be annotated: the tagger returned HTTP 403."]


# ---- packing, sanitizing, rate limits, deadline (review fixes) ----------------------------------------


def test_split_chunks_prefers_blank_lines_and_sentence_ends():
    text = "Alpha beta. Gamma delta epsilon\nzeta eta.\n\nTheta iota kappa lambda mu nu xi omicron pi"
    first = split_chunks(text, limit=60)[0][1]
    assert first.endswith(".\n\n")
    text = "word word word word word. more\nwords here and more things"
    assert split_chunks(text, limit=40)[0][1] == "word word word word word. "


def test_pack_chunks_packs_short_pages_and_maps_offsets_back():
    pages = ["TP53 here", "", "  ", "and p53 there", "x" * 30]
    chunks = pack_chunks(pages, limit=40)
    assert [c.text for c in chunks] == ["TP53 here" + PAGE_SEPARATOR + "and p53 there", "x" * 30]
    assert [(s.page, s.page_offset, s.offset, s.length) for s in chunks[0].segments] == [(0, 0, 0, 9), (3, 0, 14, 13)]
    text = chunks[0].text
    p53 = text.index("p53")
    assert locate(chunks[0], p53, p53 + 3) == (3, 4, 7)
    assert locate(chunks[0], 0, 4) == (0, 0, 4)
    # A match running over the separator (from one page into the next) is dropped.
    assert locate(chunks[0], 5, 16) is None


def test_locate_with_split_page():
    chunk = Chunk("abc", [Segment(page=2, page_offset=100, offset=0, length=3)])
    assert locate(chunk, 1, 3) == (2, 101, 103)


def test_short_pages_share_one_request():
    pages = [f"Page {i}: TP53 and aspirin." for i in range(30)]
    with mock_http() as mock:
        route = mock.post(f"{TAGGER}/GetHTML").mock(side_effect=fake_tagger_handler)
        result = asyncio.run(client().annotate(9606, ["protein", "chemical"], pages))
    assert route.call_count == 1
    for page, annotation in zip(pages, result["pages"]):
        assert [page[m["start"] : m["end"]] for m in annotation["matches"]] == ["TP53", "aspirin"]
    assert result["warnings"] == []


def test_sanitize_is_length_preserving():
    text = "a\ud800b\x00c\udfffd🧬"
    clean = sanitize(text)
    assert clean == "a\ufffdb c\ufffdd🧬" and len(clean) == len(text)
    clean.encode("utf-8")  # no lone surrogates left


def test_lone_surrogates_and_nul_do_not_break_annotation():
    page = "\ud83e TP53\x00p53 \ud800"
    with mock_http() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(side_effect=fake_tagger_handler)
        result = asyncio.run(client().annotate(9606, ["protein"], [page]))
    matches = result["pages"][0]["matches"]
    assert [page[m["start"] : m["end"]] for m in matches] == ["TP53", "p53"]


def test_rate_limited_403_is_retried():
    responses = [httpx.Response(403, text="Forbidden"), httpx.Response(429), httpx.Response(200, text=fake_gethtml("TP53"))]
    with mock_http() as mock:
        route = mock.post(f"{TAGGER}/GetHTML").mock(side_effect=responses)
        result = asyncio.run(client().annotate(9606, ["protein"], ["TP53"]))
    assert route.call_count == 3
    assert result["pages"][0]["matches"] == [{"start": 0, "end": 4, "key": P53_KEY}]


def test_rate_limit_backoff_is_longer_and_jittered():
    tagger = TaggerClient(TAGGER, backoff_s=1.0)
    plain = [tagger._delay(1, 503, None) for _ in range(20)]
    limited = [tagger._delay(1, 403, None) for _ in range(20)]
    assert all(1.0 <= d <= 2.0 for d in plain) and len(set(plain)) > 1
    assert all(5.0 <= d <= 10.0 for d in limited)
    assert all(20.0 <= tagger._delay(3, 429, None) <= 25.0 for _ in range(5))


def test_deadline_returns_partial_results():
    async def handler(request: httpx.Request) -> httpx.Response:
        form = dict(httpx.QueryParams(request.content.decode()))
        if "slow" in form["document"]:
            await asyncio.sleep(5)
        return httpx.Response(200, text=fake_gethtml(form["document"]))

    tagger = client(chunk_chars=12, deadline_s=0.5)
    with mock_http() as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(side_effect=handler)
        started = asyncio.run(_timed(tagger.annotate(9606, ["protein"], ["TP53 fast", "slow p53", "slow TP53"])))
    elapsed, result = started
    assert elapsed < 3
    assert result["pages"][0]["matches"] == [{"start": 0, "end": 4, "key": P53_KEY}]
    assert result["pages"][1]["matches"] == [] and result["pages"][2]["matches"] == []
    assert result["warnings"] == ["Pages 2-3 could not be annotated: the tagger did not finish in time."]


def test_deadline_with_nothing_done_raises():
    async def handler(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(5)
        return httpx.Response(200, text="")

    with mock_http(assert_all_called=False) as mock:
        mock.post(f"{TAGGER}/GetHTML").mock(side_effect=handler)
        with pytest.raises(TaggerError, match="did not finish in time"):
            asyncio.run(client(deadline_s=0.3).annotate(9606, ["protein"], ["TP53"]))


def test_concurrency_is_limited_across_requests():
    in_flight = 0
    peak = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal in_flight, peak
        in_flight += 1
        peak = max(peak, in_flight)
        await asyncio.sleep(0.02)
        in_flight -= 1
        form = dict(httpx.QueryParams(request.content.decode()))
        return httpx.Response(200, text=fake_gethtml(form["document"]))

    async def two_users() -> list[dict]:
        # Two clients (as two app instances would have) still share the process-wide limit.
        a, b = client(chunk_chars=10), client(chunk_chars=10)
        pages = [f"TP53 {i:04d}" for i in range(12)]
        return await asyncio.gather(a.annotate(9606, ["protein"], pages), b.annotate(9606, ["protein"], pages[::-1]))

    with mock_http() as mock:
        route = mock.post(f"{TAGGER}/GetHTML").mock(side_effect=handler)
        results = asyncio.run(two_users())
    assert route.call_count == 24
    assert 1 < peak <= 3
    assert all(len(p["matches"]) == 1 for r in results for p in r["pages"])


async def _timed(coro):
    loop = asyncio.get_running_loop()
    start = loop.time()
    result = await coro
    return loop.time() - start, result
