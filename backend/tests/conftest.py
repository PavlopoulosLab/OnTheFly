from __future__ import annotations

import html
import re
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from onthefly.config import Converters, Settings
from onthefly.main import create_app

FIXTURES = Path(__file__).parent / "fixtures"
EXAMPLES = Path(__file__).resolve().parents[2] / "examples"

TAGGER = "https://tagger.test"
STRING = "https://string.test"
FLAME = "https://flame.test"

NO_CONVERTERS = Converters(soffice=None, ocrmypdf=None, tesseract=None, gs=None)


def read_fixture(name: str) -> str:
    # newline="" keeps the text byte for byte (the tagger input contains "\n").
    with (FIXTURES / name).open(encoding="utf-8", newline="") as fh:
        return fh.read()


def make_settings(tmp_path: Path, **overrides) -> Settings:
    values = dict(
        storage_dir=tmp_path / "store",
        static_dir=tmp_path / "no-static",
        tagger_url=TAGGER,
        string_url=STRING,
        flame_url=FLAME,
        converters=NO_CONVERTERS,
    )
    values.update(overrides)
    return Settings(**values)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return make_settings(tmp_path)


@pytest.fixture
def app(settings: Settings):
    application = create_app(settings)
    application.state.tagger.backoff_s = 0  # no waiting between retries in tests
    return application


@pytest.fixture
def client(app):
    with TestClient(app) as c:
        yield c


# ---------------------------------------------------------------------------------------------------
# A fake GetHTML endpoint with the same output format as the real tagger (see fixtures/tagger_gethtml.html)
# ---------------------------------------------------------------------------------------------------

FAKE_DICTIONARY = {
    # surface form -> (key, candidates)
    "TP53": ("06543376e7415004562dd473f403abdd", "9606.ENSP00000269305"),
    "p53": ("06543376e7415004562dd473f403abdd", "9606.ENSP00000269305"),
    "COX-2": ("8cd3f347e6556f1747bf58f4db4ca34c", "9606.ENSP00000354876;9606.ENSP00000356438"),
    "aspirin": ("7480a58f25931f7355cc7213ce81f258", "-1.CIDs00002244"),
}
_WORD_RE = re.compile(r"(?<![\w-])(" + "|".join(re.escape(w) for w in FAKE_DICTIONARY) + r")(?![\w-])")


def fake_gethtml(document: str) -> str:
    """Build a GetHTML-style response for an (escaped) document, tagging FAKE_DICTIONARY words."""
    text = html.unescape(document)
    out: list[str] = []
    keys: dict[str, str] = {}
    pos = 0
    for m in _WORD_RE.finditer(text):
        word = m.group(1)
        key, refs = FAKE_DICTIONARY[word]
        keys[key] = refs
        out.append(html.escape(text[pos : m.start()], quote=False))
        out.append(
            f'<span class="reflect_match" style="background-color: #FB8072 !important;" '
            f"onMouseOver=\"startReflectPopupTimer('{key}','{word}')\" onMouseOut=\"stopReflectPopupTimer()\" "
            f"onclick=\"showReflectPopup('{key}','{word}')\">{html.escape(word, quote=False)}</span>"
        )
        pos = m.end()
    out.append(html.escape(text[pos:], quote=False))
    entities = "".join(f'\n  <span name="{k}">{v}</span>' for k, v in keys.items())
    return "".join(out) + f'<div class="reflect_entities" style="display: none;">{entities}\n</div>\n</body>\n</html>'


def fake_tagger_handler(request: httpx.Request) -> httpx.Response:
    form = dict(httpx.QueryParams(request.content.decode()))
    return httpx.Response(200, text=fake_gethtml(form["document"]))


def utf16_slice(text: str, start: int, end: int) -> str:
    """Slice `text` with JavaScript (UTF-16) indices."""
    data = text.encode("utf-16-le")
    return data[2 * start : 2 * end].decode("utf-16-le")


def mock_http(**kwargs):
    """respx router that mocks at the httpx transport level.

    respx 0.21's default httpcore-level mocking does not match requests with httpcore 1.0.9
    (methods arrive as bytes), so mock one level higher.
    """
    import respx

    return respx.mock(using="httpx", **kwargs)


def mock_upstream(**kwargs):
    """mock_http for API tests: requests from the TestClient to the app itself pass through."""
    router = mock_http(**kwargs)
    router.route(host="testserver").pass_through()
    return router
