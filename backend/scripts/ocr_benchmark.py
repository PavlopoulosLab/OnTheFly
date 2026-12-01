"""OCR benchmark on gene-rich pathway maps (see docs/OCR_BENCHMARK.md).

    cd backend && uv run python scripts/ocr_benchmark.py [--server http://127.0.0.1:8080] [--work /tmp/ocrbench]

Downloads three WikiPathways diagrams (CC0) and four KEGG maps (KEGG REST API; for local testing only, KEGG maps are
not redistributable), OCRs them with OnTheFly's OCR (onthefly.ocr: RapidOCR, PP-OCRv6) and, when installed, with
Tesseract through OCRmyPDF, and reports the share of gene boxes read. With --server, the OCR text is also annotated by
a running OnTheFly server to score entity recall/precision against the true labels (WikiPathways).
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from PIL import Image  # noqa: E402
from pypdf import PdfReader  # noqa: E402

from onthefly.config import USER_AGENT  # noqa: E402
from onthefly.ocr import flatten, recognise  # noqa: E402

WIKIPATHWAYS = ["WP707", "WP45", "WP179"]
KEGG = ["hsa04115", "hsa04110", "hsa04010", "hsa04151"]


def fetch(url: str, dest: Path) -> Path:
    if not dest.exists():
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        dest.write_bytes(urllib.request.urlopen(req, timeout=120).read())
    return dest


def wikipathways(work: Path, wp: str) -> tuple[Path, list[list[str]]]:
    base = f"https://www.wikipathways.org/wikipathways-assets/pathways/{wp}/{wp}"
    png = fetch(base + ".png", work / f"{wp}.png")
    root = ET.parse(fetch(base + ".gpml", work / f"{wp}.gpml")).getroot()
    ns = root.tag.split("}")[0] + "}" if root.tag.startswith("{") else ""
    boxes = [[dn.get("TextLabel").strip()] for dn in root.iter(f"{ns}DataNode")
             if dn.get("Type") in ("GeneProduct", "Protein", "Rna") and dn.get("TextLabel")]
    return png, boxes


def kegg(work: Path, pid: str) -> tuple[Path, list[list[str]]]:
    png = fetch(f"https://rest.kegg.jp/get/{pid}/image", work / f"{pid}.png")
    root = ET.parse(fetch(f"https://rest.kegg.jp/get/{pid}/kgml", work / f"{pid}.kgml")).getroot()
    boxes = []
    for e in root.iter("entry"):
        g = e.find("graphics")
        if e.get("type") == "gene" and g is not None and g.get("name"):
            boxes.append([a.strip().rstrip(".") for a in g.get("name").split(",") if a.strip()])
    return png, boxes


def rapidocr_text(image: Path) -> str:
    return "\n".join(line.text for line in recognise(flatten(Image.open(image))))


def tesseract_text(image: Path) -> str:
    """Tesseract as OnTheFly used it before (OCRmyPDF, default fast models)."""
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "in.png"
        flatten(Image.open(image)).save(src, dpi=(300, 300))
        out = Path(tmp) / "out.pdf"
        subprocess.run(["ocrmypdf", "--output-type", "pdf", "--quiet", str(src), str(out)], check=True, capture_output=True)
        return "\n".join(p.extract_text() or "" for p in PdfReader(str(out)).pages)


def norm(s: str) -> str:
    return re.sub(r"[^A-Z0-9αβγδεκσΑΒΓΔ]", "", s.upper())


def box_recall(boxes: list[list[str]], text: str) -> float:
    found = {norm(t) for t in re.split(r"[\s,;:()\[\]/]+", text) if t}
    return sum(any(norm(a) in found for a in aliases if norm(a)) for aliases in boxes) / max(1, len(boxes))


def entities(server: str, text: str) -> set[str]:
    if not text.strip():
        return set()
    body = json.dumps({"taxid": 9606, "categories": ["protein", "chemical", "disease"], "pages": [text]}).encode()
    req = urllib.request.Request(f"{server}/api/annotate", data=body, headers={"Content-Type": "application/json"})
    r = json.load(urllib.request.urlopen(req, timeout=180))
    return {f"{e['type']}:{e['id']}" for m in r["pages"][0]["matches"] for e in r["entities"][m["key"]]}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--server", help="running OnTheFly server, for entity scores (e.g. http://127.0.0.1:8080)")
    ap.add_argument("--work", default=str(Path(tempfile.gettempdir()) / "onthefly-ocrbench"))
    args = ap.parse_args()
    work = Path(args.work)
    work.mkdir(parents=True, exist_ok=True)

    engines = {"OnTheFly OCR (RapidOCR PP-OCRv6)": rapidocr_text}
    if shutil.which("ocrmypdf") and shutil.which("tesseract"):
        engines["Tesseract via OCRmyPDF"] = tesseract_text

    cases = [("WikiPathways " + wp, *wikipathways(work, wp)) for wp in WIKIPATHWAYS]
    cases += [("KEGG " + pid, *kegg(work, pid)) for pid in KEGG]
    print(f"{'map':22s} {'engine':34s} {'boxes':>5s} {'recall':>7s}  entities R/P   time")
    for name, image, boxes in cases:
        truth = entities(args.server, "\n".join(b[0] for b in boxes)) if args.server and name.startswith("Wiki") else None
        for ename, fn in engines.items():
            t = time.time()
            text = fn(image)
            secs = time.time() - t
            extra = ""
            if truth is not None:
                found = entities(args.server, text)
                hit = len(found & truth)
                extra = f"{hit / max(1, len(truth)):6.1%} / {hit / max(1, len(found)):6.1%}"
            print(f"{name:22s} {ename:34s} {len(boxes):5d} {box_recall(boxes, text):7.1%}  {extra:15s} {secs:5.1f}s")


if __name__ == "__main__":
    main()
