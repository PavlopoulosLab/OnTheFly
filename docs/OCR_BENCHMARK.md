# OCR benchmark: why OnTheFly uses RapidOCR (PP-OCRv6)

OnTheFly finds genes in images and scanned documents by OCR. The hardest and most useful case is a **pathway
diagram**: the gene names exist only as pixels, often in small fonts. We compared the OCR engines on such diagrams
(December 2026, Apple M3 Pro, CPU only).

## Test set and scoring

| Source | Maps | Gene boxes | Ground truth |
|---|---|---|---|
| [WikiPathways](https://www.wikipathways.org/) (CC0) | WP707 DNA damage response, WP45 G1 to S cell cycle control, WP179 Cell cycle | 323 | the exact label printed in each gene box (`TextLabel` in the GPML file) |
| [KEGG](https://www.kegg.jp/) (used locally for testing only; not redistributed) | hsa04115 p53 signaling, hsa04110 cell cycle, hsa04010 MAPK, hsa04151 PI3K-Akt | 389 | the gene symbols and aliases of each box (KGML); a box counts as read if any of them is found |

* **Gene-box recall**: share of gene boxes whose label appears in the OCR output.
* **Entity recall / precision** (WikiPathways): the OCR text and the true labels are both annotated by OnTheFly's
  tagger; recall = true entities found, precision = found entities that are true.

KEGG boxes often show an older or descriptive name that is not among the KGML aliases ("Reprimo", "14-3-3-σ",
"Cyclin E", "PAG608"), so the KEGG figures understate every engine equally; they still rank the engines.

## Results

| Engine | WikiPathways gene boxes | KEGG gene boxes | Entities, recall / precision | Time, 7 maps |
|---|---|---|---|---|
| Tesseract 5 via OCRmyPDF, as OnTheFly used it before (fast models) | 169/323 = **52.3%** | 6/389 = **1.5%** | 45.8% / 86.0% | 8 s |
| Tesseract 5 tuned (best models, sparse-text mode, 3× upscaling) | 274/323 = 84.8% | 75/389 = 19.3% | 86.2% / 97.7% | 16 s |
| RapidOCR, PP-OCRv4 (Chinese + English mobile models) | 322/323 = 99.7% | 255/389 = 65.6% | 100% / 97.8% | 5 s |
| **RapidOCR, PP-OCRv6 small (OnTheFly now)** | **323/323 = 100%** | **265/389 = 68.1%** | **100% / 98.1%** | 7 s |

Per map (gene-box recall):

| Map | Tesseract (before) | Tesseract tuned | PP-OCRv4 | PP-OCRv6 |
|---|---|---|---|---|
| WP707 DNA damage response | 21.6% | 91.9% | 98.6% | 100% |
| WP45 G1 to S cell cycle control | 60.5% | 86.0% | 100% | 100% |
| WP179 Cell cycle | 62.0% | 81.0% | 100% | 100% |
| KEGG hsa04115 p53 signaling | 0% | 18.2% | 71.2% | 75.8% |
| KEGG hsa04110 Cell cycle | 1.8% | 25.9% | 69.6% | 72.3% |
| KEGG hsa04010 MAPK signaling | 3.3% | 17.4% | 64.5% | 67.8% |
| KEGG hsa04151 PI3K-Akt signaling | 0% | 14.4% | 57.8% | 57.8% |

## Why PP-OCRv6 rather than PP-OCRv4

On running text, PP-OCRv4 drops the spaces between words once the text is small ("TP53bindsMDM2andCDKN1A", so the
tagger finds nothing) and confuses `1` and `l` ("BRCAl", "IL-l"). PP-OCRv6 keeps the spaces, reads "BRCA1" and
"IL-1" correctly, keeps Greek letters ("NF-κB") and returns a box for every word, so OnTheFly places each word of
its invisible text layer exactly over the word in the image (the highlights line up).

| Model | "TP53 binds MDM2 and CDKN1A" at half size | "BRCA1 … IL-1 and NF-κB" |
|---|---|---|
| PP-OCRv4 | `TP53bindsMDM2andCDKN1A` | `BRCAl … IL-l and NF-kB` |
| PP-OCRv5 English | split into fragments | `BRCA1 … IL-1 and NF-kB` |
| **PP-OCRv6 small** | `TP53 binds MDM2 and CDKN1A` | `BRCA1 … IL-1 and NF-κB` |

## Other engines considered

* **Surya**: very accurate with layout analysis, but best on a GPU and much heavier to host.
* **docTR**, **EasyOCR**: good, but slower than RapidOCR on CPU and not more accurate on diagrams.
* **Vision-language OCR** (e.g. olmOCR, Qwen-VL models, Mistral OCR): excellent on messy scans, but they return text
  without reliable word positions (OnTheFly needs them for the highlights), may silently "correct" text (risky for
  exact gene names), and need a GPU or a cloud API.
* **Cloud OCR** (Google Document AI, AWS Textract, Azure): would send users' documents to a third party.

## Reproducing

`backend/scripts/ocr_benchmark.py` downloads the maps (KEGG through its REST API, for local use only), runs the
engines that are installed and prints these tables. It needs a running OnTheFly server for the entity scores.

```bash
cd backend
uv run python scripts/ocr_benchmark.py --server http://127.0.0.1:8080
```

Tesseract is optional (it is compared only if `ocrmypdf` and `tesseract` are on the PATH).
