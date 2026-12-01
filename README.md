<p align="center"><img src="frontend/public/logo.svg" alt="OnTheFly logo" width="560"></p>

# OnTheFly 3.0

OnTheFly is a web application that finds biomedical entities in documents. Upload your files or paste text,
read each document in its original layout with the recognised entities highlighted, and collect the genes,
proteins, chemicals and other terms in sortable tables. Selected genes go to
[Flame 3.0](https://flame-enricher.org) in one click for functional enrichment.

- **Upload or paste**: PDF, Office documents, spreadsheets, flat text, images, PostScript and XML files, or pasted
  text (see [Supported formats and limits](#supported-formats-and-limits)).
- **Layout-preserving view**: every document is converted to PDF on the server and shown with
  [pdf.js](https://mozilla.github.io/pdf.js/), so fonts, columns, tables and figures look as in the original.
  Scanned PDFs and images are made searchable with OCR.
- **Highlighted entities with hover popups**: genes/proteins of the chosen organism, chemical compounds,
  organisms, Gene Ontology terms (biological process, cellular component, molecular function), tissues,
  diseases, environments and phenotypes (APO, FYPO, MPheno, NBO, Mammalian Phenotype) are recognised by the
  [JensenLab tagger](https://jensenlab.org/) and coloured by category. Hovering over a match shows its identifier
  and links to the relevant databases (STRING, Ensembl, UniProt, GeneCards, PubChem, NCBI Taxonomy, QuickGO,
  OLS, TISSUES, DISEASES, MGI).
- **Grouped, sortable tables**: one table per category. Duplicates are grouped: different spellings of the
  same entity ("p53", "TP53") share one row with mention counts per spelling and per document. Ambiguous
  matches (one name, several candidate entities) are grouped and flagged, and each candidate can be selected
  on its own.
- **Send genes to Flame 3.0**: select all, none or individual genes, in the tables or in the document popups,
  and send them to Flame as one merged list or as one list per document.

## Functional enrichment with Flame 3.0

<img src="frontend/public/flame-logo.png" alt="Flame 3.0 logo" width="90" align="left">

**[Flame 3.0](https://flame-enricher.org) now takes care of functional enrichment.** OnTheFly sends the selected
genes to Flame's API, which creates a new workspace with your lists and returns its link; OnTheFly opens it in a
new tab. No account is needed.

In Flame you can analyse the lists with eight established enrichment tools (g:Profiler, STRING, Enrichr,
WebGestalt, PANTHER, GeneCodis, Reactome, clusterProfiler) for over-representation or gene set enrichment, run
literature enrichment (PubMed, GeneSigDB, Rummagene), explore the STRING protein network with module detection,
find transcription factors, kinases and drug signatures related to the list, see KEGG maps with your genes
highlighted, compare lists and tools, and export publication-ready figures.

<br clear="left">

## What changed in 3.0

OnTheFly 3.0 is a rewrite of OnTheFly 2.0 that keeps the text-mining part only.

- **No R/Shiny.** The server is a Python [FastAPI](https://fastapi.tiangolo.com/) application and the web app is
  written in React and TypeScript. One Docker image runs everything.
- **No pdf2htmlEX.** Documents are converted to PDF and displayed with pdf.js; the highlights are drawn on the
  pdf.js text layer, so they line up with the rendered words.
- **Removed analyses, now done in Flame 3.0:** functional enrichment (g:Profiler, aGOtool), literature
  (publication) enrichment, and the STRING protein-protein and STITCH protein-chemical interaction networks.
  Flame offers all of these and more, so OnTheFly no longer duplicates them.
- **New tables**: duplicates and ambiguous matches are grouped, and gene selection is shared between the tables
  and the document popups.

OnTheFly 2.0 (R/Shiny) remains available in this repository's git history and as the Docker image
[`pavlopouloslab/onthefly`](https://hub.docker.com/r/pavlopouloslab/onthefly).

## Supported formats and limits

| Format | Extensions | Converted to PDF with |
|---|---|---|
| PDF | `.pdf` | used as is; OCRmyPDF adds a text layer to scanned PDFs |
| Office texts | `.doc` `.docx` `.odt` `.rtf` | LibreOffice |
| Spreadsheets | `.xls` `.xlsx` `.ods` | LibreOffice |
| Flat text | `.txt` `.tsv` `.csv` | built-in (CSV/TSV shown as a table) |
| XML | `.xml` | built-in |
| Images | `.bmp` `.png` `.jpg` `.jpeg` `.tif` `.tiff` | OCRmyPDF (Tesseract OCR) |
| PostScript | `.ps` `.eps` | Ghostscript (then OCR if there is no text) |
| Pasted text | – | built-in |

Limits: **10 MB per file** and **10 documents** at a time (configurable). Uploaded files are deleted after 24 hours.

## Quick start with Docker

```bash
git clone https://github.com/PavlopoulosLab/OnTheFly.git
cd OnTheFly
docker compose up -d
```

Open http://localhost:8080. The image contains the web app, the server and all converters (LibreOffice,
OCRmyPDF/Tesseract, Ghostscript). Documents are kept in the `onthefly-data` volume until they expire.

Settings from the [configuration table](#configuration) can be given in the shell or in a `.env` file next to
`docker-compose.yml`, e.g. `ONTHEFLY_MAX_FILE_MB=20` or `ONTHEFLY_HTTP_PORT=9000` (host port). For a public
deployment, run the container behind an HTTPS reverse proxy (nginx, Caddy, …) and publish the port on
`127.0.0.1` only.

Without Compose:

```bash
docker build -t onthefly:3.0.0 .
docker run -d --name onthefly -p 8080:8080 -v onthefly-data:/data onthefly:3.0.0
```

## Local development

Requirements: Python ≥ 3.11 with [uv](https://docs.astral.sh/uv/), and Node.js ≥ 20.

```bash
# Server (http://localhost:8080)
cd backend
uv sync
uv run uvicorn onthefly.main:app --reload --port 8080

# Web app with hot reload (http://localhost:5174; /api is proxied to port 8080)
cd frontend
npm install
npm run dev
```

To serve the built web app from the Python server instead, run `npm run build` in `frontend/`; the server
serves `frontend/dist` when it exists (`ONTHEFLY_STATIC_DIR`).

### Optional system tools

Some conversions need programs on the server. The server finds them on the `PATH` (or through the variables
below) and reports which ones are installed in `GET /api/config`; a file that needs a missing tool is refused
with an explanatory message (HTTP 503).

| Tool | Needed for | Debian/Ubuntu packages |
|---|---|---|
| [LibreOffice](https://www.libreoffice.org/) | `.doc .docx .odt .rtf .xls .xlsx .ods` | `libreoffice-writer libreoffice-calc` |
| [OCRmyPDF](https://ocrmypdf.readthedocs.io/) + [Tesseract](https://github.com/tesseract-ocr/tesseract) | images; scanned PDFs | `ocrmypdf tesseract-ocr tesseract-ocr-eng` |
| [Ghostscript](https://www.ghostscript.com/) | `.ps .eps` (OCRmyPDF needs it too) | `ghostscript` |

On macOS: `brew install --cask libreoffice` and `brew install ocrmypdf tesseract ghostscript`.

Without any of them, OnTheFly still handles PDF files that contain text, `.txt`, `.tsv`, `.csv`, `.xml` and
pasted text: these are rendered to PDF in pure Python with bundled fonts.

## Configuration

Environment variables of the server:

| Variable | Default |
|---|---|
| `ONTHEFLY_MAX_FILE_MB` | `10` |
| `ONTHEFLY_MAX_FILES` | `10` |
| `ONTHEFLY_STORAGE_DIR` | system temp dir + `/onthefly` (`/data` in Docker) |
| `ONTHEFLY_RETENTION_HOURS` | `24` |
| `ONTHEFLY_CONVERT_TIMEOUT_S` | `180` |
| `ONTHEFLY_STATIC_DIR` | `../frontend/dist` (serves the built web app if present; `/app/frontend/dist` in Docker) |
| `TAGGER_URL` | `https://tagger.jensenlab.org` |
| `STRING_URL` | `https://string-db.org` |
| `FLAME_URL` | `https://flame-enricher.org` |
| `SOFFICE_BIN`, `OCRMYPDF_BIN`, `GS_BIN` | `soffice`, `ocrmypdf`, `gs` |

`docker-compose.yml` also reads `ONTHEFLY_HTTP_PORT` (host port, default `8080`).

## REST API

The web app uses a small JSON API, which can also be called directly. Errors are returned as
`{"detail": "<message>"}` with a 4xx/5xx status. The request and response shapes are defined in
[`frontend/src/types.ts`](frontend/src/types.ts).

| Method & path | Purpose |
|---|---|
| `GET /api/config` | limits, accepted extensions, installed converters, version |
| `GET /api/organisms` | organisms that can be tagged (and whether Flame supports them) |
| `POST /api/documents` | upload a file (multipart field `file`); returns the document's id and PDF link |
| `POST /api/documents/text` | create a document from text: `{"name": "...", "text": "..."}` |
| `GET /api/documents/{id}/pdf` | the converted PDF |
| `DELETE /api/documents/{id}` | delete a document |
| `POST /api/annotate` | tag page texts; returns match offsets and the candidate entities of each match |
| `POST /api/resolve` | gene/protein names and descriptions from STRING |
| `POST /api/flame` | send gene lists to Flame 3.0; returns the workspace link |
| `GET /api/health` | `{"status": "ok"}` |

Find the genes and chemicals in a text (offsets are JavaScript string indices into each page string; a match
key with more than one candidate in `entities` is ambiguous):

```bash
curl -s http://localhost:8080/api/annotate \
  -H 'Content-Type: application/json' \
  -d '{"taxid": 9606, "categories": ["protein", "chemical"],
       "pages": ["Aspirin reduces COX-2 expression and activates p53."]}'
```

Send two gene lists to Flame 3.0 for human (taxid 9606) and get the link of the new Flame workspace:

```bash
curl -s http://localhost:8080/api/flame \
  -H 'Content-Type: application/json' \
  -d '{"organism": 9606,
       "lists": [{"name": "paper1", "genes": ["ENSP00000269305", "ENSP00000256078"]},
                 {"name": "paper2", "genes": ["ENSP00000269305", "ENSP00000275493"]}]}'
```

## Project layout

```
backend/              Python server (FastAPI), managed with uv
  onthefly/           main.py (routes), config.py, storage.py, convert.py (conversion to PDF),
                      tagger.py (JensenLab tagger), resolve.py (STRING), flame.py (Flame 3.0 client),
                      data/organisms.json, fonts/
  tests/              pytest
frontend/             web app (React + TypeScript, Vite, pdf.js)
  public/             logos
  src/                types.ts, api.ts, categories.ts, links.ts (shared contract)
                      viewer/ (document viewer, highlights, popups), tables/ (grouping, entity tables),
                      flame/ (Send to Flame), pages/ (Help, About), components/
examples/             example input files of every supported type
docs/ARCHITECTURE.md  design, API, entity categories, grouping rules
Dockerfile, docker-compose.yml
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how annotation, offsets, grouping and the Flame
hand-off work.

## Tests

```bash
cd backend && uv run pytest      # server
cd frontend && npm test          # web app (vitest)
```

## Citation

If you use OnTheFly, please cite:

* Baltoumas F.A., Zafeiropoulou S., Karatzas E., Paragkamian S., Thanati F., Iliopoulos I., Eliopoulos A.G.,
  Schneider R., Jensen L.J., Pafilis E., Pavlopoulos G.A. (2021)
  **OnTheFly<sup>2.0</sup>: a text-mining web application for automated biomedical entity recognition, document
  annotation, network and functional enrichment analysis.** *NAR Genomics and Bioinformatics* 3(4):lqab090.
  doi: [10.1093/nargab/lqab090](https://doi.org/10.1093/nargab/lqab090)

If you analyse your genes with Flame, please also cite:

* Karatzas E., Baltoumas F.A., Aplakidou E., Kontou P.I., Stathopoulos P., Stefanis L., Bagos P.G., Pavlopoulos G.A.
  (2023) **Flame (v2.0): advanced integration and interpretation of functional enrichment results from multiple
  sources.** *Bioinformatics* 39(8):btad490. doi: [10.1093/bioinformatics/btad490](https://doi.org/10.1093/bioinformatics/btad490)
* Thanati F., Karatzas E., Baltoumas F.A., Stravopodis D.J., Eliopoulos A.G., Pavlopoulos G.A. (2021)
  **FLAME: a web tool for functional and literature enrichment analysis of multiple gene lists.**
  *Biology* 10(7):665. doi: [10.3390/biology10070665](https://doi.org/10.3390/biology10070665)

Entity recognition is done by the JensenLab tagger (https://tagger.jensenlab.org).

## License

OnTheFly is licensed under the GNU General Public License v3.0 (GPL-3). See [LICENSE](LICENSE).
