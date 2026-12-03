# OnTheFly 3.0 architecture

OnTheFly 3.0 keeps the text-mining part of OnTheFly 2.0 and drops everything else. The R/Shiny
application, functional enrichment (g:Profiler, aGOtool), publication enrichment and the STRING/STITCH
network viewers are gone. Gene lists are sent to [Flame 3.0](https://flame-enrich.org), which does the
functional enrichment.

```
browser (React + TypeScript, Vite)                    server (Python, FastAPI)
---------------------------------                    ------------------------
upload file / paste text  ───────────────────────▶  POST /api/documents        convert anything to PDF
pdf.js renders PDF pages + text layer  ◀──────────  GET  /api/documents/{id}/pdf
page texts (exact pdf.js strings)  ──────────────▶  POST /api/annotate          JensenLab tagger GetHTML
highlights + hover popups + tables  ◀────────────   matches (offsets) + entity candidates
protein ids  ────────────────────────────────────▶  POST /api/resolve           STRING get_string_ids (names)
selected genes  ─────────────────────────────────▶  POST /api/flame             Flame POST /api/legacy → link
```

## Why PDF + pdf.js

Every format is turned into a PDF on the server and displayed with pdf.js in the browser, so the page
looks like the original (fonts, columns, tables, figures). pdf.js draws a transparent text layer over each
page; that text is what gets annotated, so highlight positions line up with the rendered words. This
replaces pdf2htmlEX, which is unmaintained and hard to install.

| Input | Conversion (server) | Needs |
|---|---|---|
| `.pdf` | passed through; pages without text get an invisible OCR text layer (RapidOCR, PP-OCRv6), merged onto the original page | nothing (OCR is a Python dependency) |
| `.doc .docx .odt .rtf` | LibreOffice `soffice --headless --convert-to pdf` | LibreOffice |
| `.xls .xlsx .xlsm .ods` | read with python-calamine; every visible, non-empty sheet rendered as a table (fpdf2), each sheet starting on a new page; `DocumentInfo.sections` gives each sheet's page range | nothing |
| `.txt .tsv .csv .xml` | rendered to PDF in pure Python (fpdf2, bundled DejaVu fonts; CSV/TSV as a table) | nothing |
| `.bmp .png .jpg .jpeg .tif .tiff` | RapidOCR (PP-OCRv6) → PDF page with the image and an invisible text layer, word by word (`ocr.py`, in the worker) | nothing |
| `.ps .eps` | Ghostscript `ps2pdf`; OCR if the result has no text | Ghostscript |

Limits: 50 MB per file, 30 documents at a time (`ONTHEFLY_MAX_FILE_MB`, `ONTHEFLY_MAX_FILES`).

## Annotation

The browser extracts each page's text with pdf.js exactly as the text layer will show it: for every
`textContent` item, append `item.str`, then `"\n"` if `item.hasEOL`. Offsets in the API are UTF-16 code
unit offsets into that page string (JavaScript string indices).

The server sends each page (HTML-escaped) to `https://tagger.jensenlab.org/GetHTML`. The tagger returns the
same text with every match wrapped in `<span class="reflect_match" ... showReflectPopup('<key>', ...)>`
and appends `<div class="reflect_entities">` with `<span name="<key>">type.id;type.id</span>` per key.
Removing the spans and unescaping gives back the original text byte for byte, so match offsets are exact.
A key with more than one `type.id` is an **ambiguous** match (e.g. "COX-2" → two Ensembl proteins).
Synonyms share a key ("p53" and "TP53").

Python computes offsets in Unicode code points; the server converts them to UTF-16 offsets before
returning them (characters outside the BMP count as 2).

Tagger type codes → categories (`frontend/src/categories.ts` is the single source of truth in the UI):

| Category key | Tagger code | Label | Highlight colour |
|---|---|---|---|
| `protein` | the organism's NCBI taxonomy id (e.g. 9606) | Gene / protein | `#FB8072` |
| `chemical` | -1 | Chemical compound | `#FDB462` |
| `organism` | -2 | Organism | `#FFFFB3` |
| `go_bp` | -21 | GO biological process | `#D9D9D9` |
| `go_cc` | -22 | GO cellular component | `#D9D9D9` |
| `go_mf` | -23 | GO molecular function | `#D9D9D9` |
| `tissue` | -25 | Tissue | `#8DD3C7` |
| `disease` | -26 | Disease | `#80B1D3` |
| `environment` | -27 | Environment (ENVO) | `#B3DE69` |
| `apo` | -28 | APO phenotype | `#80B1D3` |
| `fypo` | -29 | FYPO phenotype | `#80B1D3` |
| `mpheno` | -30 | MPheno phenotype | `#80B1D3` |
| `nbo` | -31 | NBO behaviour | `#80B1D3` |
| `mammalian_phenotype` | -36 | Mammalian phenotype | `#80B1D3` |

`type.id` is split at the first `.`: `9606.ENSP00000269305` → type 9606, id `ENSP00000269305`;
`-1.CIDs00002244` → type -1, id `CIDs00002244`. A positive type is always a protein of that organism.

## Duplicates and ambiguity (tables)

- A **mention** is one highlighted match: document, page, offsets, key, surface text.
- **Unambiguous** keys (one candidate) are grouped by identifier (`type:id`). Different surface forms and
  keys that resolve to the same identifier land in one row, with mention counts per surface form
  ("p53 ×3, TP53 ×1") and per document.
- **Ambiguous** keys (two or more candidates) are grouped by their candidate set. Each ambiguous row is
  flagged and expands to one sub-row per candidate; candidates are selected individually and are never
  selected by "Select all" unless the user opts in.
- Selection is per identifier (`type:id`), shared by the tables and the document popups.

The entity panel shows an **All** tab with every term and one tab per category group (Genes/proteins,
Chemicals, Organisms, Gene Ontology, Tissues, Diseases & phenotypes, Environments) that has matches, each
with its count. Every tab is the same sortable, grouped table; Select all / none and CSV download act on
the visible rows of the current tab. Scope: current document, current sheet, or all documents.

## Documents, sheets and tabs

Every uploaded file, pasted text or example is its own document tab. A spreadsheet's worksheets are
sheet tabs inside its document tab (from `DocumentInfo.sections`); the viewer shows the pages of the
active sheet. Mentions know their page, so they map to a sheet.

Every document has its own organism (`LoadedDocument.organism`, an NCBI taxonomy id), asked for in a dialog
(`OrganismDialog.tsx`) before files, pasted text or examples are added: one organism for all of them, or one
each. The organism selector in the sidebar is only the default for new documents. "Change organism…"
(next to the view tabs, and in the document list) sets a document's organism and re-annotates that
document only; `docState.organismOf` gives the organism a document is annotated with.

## Sending to Flame

Only gene/protein identifiers can be sent. The server posts to Flame's v2-compatible endpoint
`POST {FLAME_URL}/api/legacy` with body `{"<list name>": ["ENSP…", …], …, "organism": <taxid>}`. Flame
creates a fresh anonymous workspace, resolves the identifiers itself (`USERINPUT`), and returns
`{"workspace": "…", "url": "…/w/<id>", "lists": […]}`; the browser opens that link. The call goes through
the OnTheFly server because Flame sends no CORS headers.

Two entry points use this call. Each document's (or sheet's) Entities tab has a **Send to Flame** button
(`flame/QuickFlame.tsx`) that sends one list with that tab's genes only: the selected ones, or all genes recognised
unambiguously when none is selected, for the document's own organism. Combining several documents is a separate,
global page, **Gene Lists for Flame** (`#/flame`, `pages/FlameLists.tsx` around `flame/SendToFlame.tsx`): it lists every
annotated document (and every sheet of a workbook) with its number of selected genes; the user ticks any number
of them (Select all / none) and sends them **in one call**, so Flame opens a single workspace holding all lists. Lists: one per ticked document/sheet (named
`file` or `file › sheet`, only the selected genes that occur there) or one merged, de-duplicated list
(user's choice). Organisms Flame does not support are flagged in the UI
(`organisms.json` → `inFlame`).

## REST API (server)

All JSON; errors are `{"detail": "<human readable message>"}` with a 4xx/5xx status.

| Method & path | Body / params | Response |
|---|---|---|
| `GET /api/config` | – | `AppConfig` |
| `GET /api/organisms` | – | `Organism[]` |
| `POST /api/documents` | multipart `file` | `DocumentInfo` (201); 413 too large, 415 unsupported type, 422 conversion failed, 503 converter not installed, 507 storage full |
| `GET /api/examples` | – | `ExampleFile[]` (bundled example files, grouped) |
| `GET /api/examples/{file}` | – | the example file itself (download) |
| `POST /api/examples/{file}/load` | – | `DocumentInfo` (201): opens the example as a document, same as uploading it; 404 unknown file, 503 converter not installed, 507 storage full |
| `POST /api/documents/text` | `{"name"?: str, "text": str}` | `DocumentInfo` (201); 413 too long, 507 storage full |
| `POST /api/network/send` | `{tool: "norma" \| "arena3d", name, nodes[{name, group, color, mentions}], edges[{source, target, weight}]}` (≤ 2,000 terms, 10,000 links) | `{tool, url}`; the server builds the viewer's payload (`viz.py`), posts it, and accepts only a link to the configured host |
| `POST /api/network/known` | `{taxid, pairs[{a:{type,id}, b:{type,id}}]}` (≤ 2 MB) | `{results[{checked, known, sources[{db, channel, score, evidence, source, url}]}], notes[]}` in input order: STRING `/api/json/network` (gene–gene, score ≥ 400, one call), JensenLab `Knowledge`/`Experiments` (gene–disease, gene–tissue; chemical–gene and chemical–disease in `Knowledge`), ≤ 80 look-ups per request, cached 24 h (`known.py`) |
| `POST /api/genes/map` | `{taxid, ids[≤ 5,000], ortholog_taxid?}` | `{organism, ortholog_organism, genes{ensp: {entrez[], uniprot[], hgnc[], symbol, description, orthologs[{gene, symbol}]}}}`: g:Profiler g:Convert (ENTREZGENE_ACC, UNIPROTSWISSPROT_ACC, HGNC_ACC, ENTREZGENE) and g:Orth; taxid → organism from `organisms_list` (cached); 422 unsupported organism, 502/504 upstream errors (`genemap.py`) |
| `POST /api/documents/{id}/annotated-pdf` | `{annotations[{page, quads[[8 numbers]], color, title, contents}]}` (≤ 32 MB, ≤ 50,000 annotations) | `application/pdf` attachment: the worker (`annotate-pdf`, `pdf_annotate.py`) adds `/Highlight` annotations with QuadPoints computed in the browser from pdf.js text items (`viewer/pdfHighlights.ts`) |
| `POST /api/literature/search` | `{db: "pubmed" \| "pmc", term (≤ 1,000), start (≤ 990)}` | `{db, count, start, translation, results[{id, pmid, pmcid, doi, title, authors, journal, year}]}`: NCBI esearch (relevance) + esummary, 10 per page, requests spaced for NCBI's rate limit (`entrez.py`) |
| `POST /api/literature/preview` | `{"id": str}` | `{id, pmid, pmcid, doi, title, authors, journal, year, abstract (≤ 1,500 characters), openAccess, source}` from one Europe PMC search; 404 not found, 422 bad id (`literature.preview_article`) |
| `POST /api/documents/literature` | `{"id": str}` (PubMed ID, PMC ID, DOI or article link) | `DocumentInfo` (201): Europe PMC full text (JATS → text: title, abstract, sections, captions; no references) when open access, else title and abstract with a warning; 404 not found, 422 bad id, 502/504 Europe PMC errors (`literature.py`) |
| `GET /api/documents/{id}/pdf` | – | `application/pdf` |
| `DELETE /api/documents/{id}` | – | 204 |
| `POST /api/annotate` | `AnnotateRequest` | `AnnotateResponse`; 502 if the tagger fails |
| `POST /api/resolve` | `{"taxid": int, "ids": [str]}` (≤ 2,000 ids) | `{"proteins": {id: {"id","name","annotation"}}}` (best effort; missing and malformed ids are omitted) |
| `POST /api/flame` | `FlameRequest` | `FlameResponse`; 502 with Flame's message if Flame refuses or is unreachable |
| `GET /api/health` | – | `{"status": "ok"}` |

The TypeScript shapes are in `frontend/src/types.ts` and are authoritative for both sides.

Stored files live under `ONTHEFLY_STORAGE_DIR` (default: a temp dir) as `<uuid>/original.<ext>` and
`<uuid>/document.pdf`, and are deleted after `ONTHEFLY_RETENTION_HOURS` (default 24). Uploaded file
names are never passed to a shell: converters run with argument lists, inside the document's own
directory, with a timeout (`ONTHEFLY_CONVERT_TIMEOUT_S`, default 120).

## Configuration (environment variables)

| Variable | Default |
|---|---|
| `ONTHEFLY_MAX_FILE_MB` | `50` |
| `ONTHEFLY_MAX_FILES` | `30` |
| `ONTHEFLY_STORAGE_DIR` | system temp dir + `/onthefly` |
| `ONTHEFLY_RETENTION_HOURS` | `24` |
| `ONTHEFLY_CONVERT_TIMEOUT_S` | `120` |
| `ONTHEFLY_ANNOTATE_TIMEOUT_S` | `120` (browser limit per document; tagger deadline 15 s less) |
| `ONTHEFLY_MAX_OFFICE_MB` | `10` (.doc, .docx, .odt, .rtf) |
| `ONTHEFLY_MAX_SPREADSHEET_MB` | `5` (.xls, .xlsx, .xlsm, .ods) |
| `ONTHEFLY_MAX_STORAGE_MB` | `10240` (storage quota; 507 when full) |
| `ONTHEFLY_MAX_PDF_MB` | `100` (largest converted PDF kept) |
| `ONTHEFLY_WORKER_MEMORY_MB` | `2048` (address-space limit of the parsing worker; Linux only) |
| `ONTHEFLY_OCR_MEMORY_MB` | `8192` (address-space limit of the OCR worker; Linux only) |
| `ONTHEFLY_STATIC_DIR` | `../frontend/dist` (serves the built web app if present) |
| `ONTHEFLY_EXAMPLES_DIR` | `../examples` (bundled example files) |
| `TAGGER_URL` | `https://tagger.jensenlab.org` |
| `STRING_URL` | `https://string-db.org` |
| `FLAME_URL` | `https://flame-enrich.org` |
| `NORMA_URL` | `https://normaviz.org` (`POST /api/external`; groups = entity types; links last 24 h) |
| `ARENA3D_URL` | `https://www.arena3d.org` (`POST /api/open`; layers = entity types; links last 1 h) |
| `EUROPEPMC_URL` | `https://www.ebi.ac.uk/europepmc/webservices/rest` (articles by PubMed ID, PMC ID or DOI; responses ≤ 30 MB, 45 s timeout) |
| `JENSENLAB_API_URL` | `https://api.jensenlab.org` (DISEASES/TISSUES/knowledge look-ups for known associations) |
| `ENTREZ_URL` | `https://eutils.ncbi.nlm.nih.gov/entrez/eutils` (PubMed / PMC search) |
| `NCBI_API_KEY` | – (optional) |
| `GPROFILER_URL` | `https://biit.cs.ut.ee/gprofiler` (g:Convert, g:Orth) |
| `FLAME_PUBLIC_URL` | – (public Flame address when `FLAME_URL` is internal; workspace links must point to one of the two) |
| `SOFFICE_BIN`, `GS_BIN` | `soffice`, `gs` |

## Example files

The 13 files in `examples/` are served by the backend (`/api/examples`). The web app has an Examples menu
that opens any of them in one click, and links of the form `/#/annotate?example=<file>` open the app with
that example loaded (used by the Help page). Examples needing a converter the server lacks are shown
disabled with the reason.

## Layout

```
backend/onthefly/   FastAPI app: main.py (routes), config.py, storage.py, convert.py, tagger.py,
                    resolve.py (STRING), flame.py, data/organisms.json, fonts/
backend/tests/      pytest (tagger parsing, offsets, conversion of text formats, Flame client, API)
frontend/src/       types.ts, api.ts, categories.ts (shared contract)
                    viewer/   pdf.js viewer, highlighting, hover popups
                    tables/   grouping.ts (duplicates/ambiguity), links.ts (database links), EntityTable
                    flame/    SendToFlame panel
                    pages/    Help, About
                    App.tsx, main.tsx, styles.css, components/ (header, upload, document list, options)
examples/           example input files
```

## Hardening

Uploaded files are untrusted. The server limits what one request or one file can cost (values in
`backend/onthefly/`; the environment variables are in the configuration table above):

| Limit | Value | Where |
|---|---|---|
| PDF decompression caps (pypdf) | ≤ 50 MB declared stream length, ≤ 20 MB output per decoded stream/image, ≤ 100 MB decoding work per stream | `convert.PYPDF_LIMITS` |
| Zip-based files (.docx .xlsx .odt .ods) | ≤ 300 MB unpacked, ≤ 10,000 entries | `convert.MAX_UNZIPPED_BYTES`, `MAX_ZIP_ENTRIES` |
| PDF pages handled | ≤ 5,000 (annotate requests too) | `convert.MAX_PDF_PAGES`, `main.MAX_PAGES` |
| Rendered text pages (text, CSV/TSV, XML, pasted text, spreadsheets) | ≤ ~2,000 pages, ≤ 3,000,000 characters; the rest is cut with a warning | `render.MAX_RENDER_PAGES`, `MAX_TEXT_CHARS` |
| Tables | ≤ 60,000 cells and ≤ 200 columns per table (14 columns per printed band); spreadsheets ≤ 50 sheets and ≤ 250,000 cells per workbook | `render.MAX_TABLE_CELLS`, `MAX_TABLE_COLUMNS`; `sheets.MAX_SHEETS`, `MAX_WORKBOOK_CELLS` |
| XML pretty-printing | only up to 1,500,000 characters; larger files are shown as they are | `render.MAX_PRETTY_XML_CHARS` |
| Parsing in a separate process | pypdf, python-calamine and the OCR (RapidOCR, pypdfium2) run in `onthefly.worker` with a wall-clock timeout and an address-space limit (`ONTHEFLY_WORKER_MEMORY_MB`, default 2048; OCR: `ONTHEFLY_OCR_MEMORY_MB`, default 8192); images over 60 megapixels and TIFFs over 200 pages are refused or cut | `worker.py`, `ocr.py` |
| Converted PDF size | ≤ `ONTHEFLY_MAX_PDF_MB` (100) | `config.py` |
| JSON bodies (checked before parsing; 413 above) | `/api/annotate` ≤ 3,000,000 characters per request (the web app sends long documents in batches of ≤ 2,500,000, `annotateBatches.ts`, with `pageOffset`), `/api/resolve` 512 KB (≤ 2,000 ids), `/api/flame` 8 MB (≤ 10 lists, ≤ 20,000 ids per list); pasted text ≤ `ONTHEFLY_MAX_FILE_MB` | `main.BODY_LIMITS` |
| Storage quota | everything under `ONTHEFLY_STORAGE_DIR` ≤ `ONTHEFLY_MAX_STORAGE_MB` (10240); new documents get 507 when full; expired documents are removed by a periodic cleanup | `main.py`, `storage.py` |
| Conversions | at most 3 at a time; one overall deadline per conversion, `ONTHEFLY_CONVERT_TIMEOUT_S`, shared by all its steps (each step's own timeout is shortened to what is left); stopped, and its process group killed, when the client disconnects | `main.CONCURRENT_CONVERSIONS`, `convert.conversion_job` |
| OCR | ONNX Runtime with 2 threads (`ONTHEFLY_OCR_THREADS`); ≤ 200 pages rendered and ≤ 300 megapixels per document (blank pages count), the rest kept without text and a warning; model files checked against pinned SHA-256, never downloaded at run time | `ocr.MAX_OCR_PAGES`, `OCR_PIXEL_BUDGET`, `MODELS` |
| Per-client limits (429 + `Retry-After`) | ≤ 6 conversions in flight (queued or running) per address; per 10 minutes ≤ 120 conversions, 600 annotate, 600 resolve, 60 Flame requests; in memory, per process; `ONTHEFLY_RATE_LIMITS=0` turns them off. Behind a proxy the address comes from `X-Forwarded-For`, trusted only from `FORWARDED_ALLOW_IPS` | `main.RATE_LIMITS`, `CLIENT_CONVERSIONS`, `security.ClientLimits` |
| Cross-site requests | POST/PUT/PATCH/DELETE on `/api/` refused (403) when the browser marks them `Sec-Fetch-Site: cross-site`, or (older browsers) their `Origin` is not the host; `/api/documents/text` accepts `application/json` only. Non-browser clients send neither header | `security.CrossSiteGuardMiddleware` |
| Response headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`; CSP `default-src 'self'`, scripts from the server plus the SHA-256 of the inline theme script of `index.html` (computed at start-up), `frame-ancestors 'none'`, `object-src 'none'`; document PDFs: `CSP: sandbox`, `Cache-Control: private, no-store` | `security.SecurityHeadersMiddleware` |
| Range requests | multi-range or over-long `Range` headers are dropped (the whole file is sent): quadratic range parsing, CVE-2025-62727; Starlette ≥ 0.49.1 | `security.RangeGuardMiddleware` |
| API docs | `/api/docs` (Swagger UI from a CDN) only with `ONTHEFLY_API_DOCS=1` | `main.py` |
| Tagger | ≤ 3 requests in flight for the whole process (all users together), retries with back-off on 403/429/5xx, and a 150 s deadline per annotation request (it then returns what it has, with a warning) | `tagger.CONCURRENCY`, `DEADLINE_S` |

Deployment: the Docker container runs as an unprivileged user with all Linux capabilities dropped and
`no-new-privileges`, at most 6 GB of memory and 4 CPUs, its port published on 127.0.0.1 only, and
`MALLOC_ARENA_MAX=2` (`docker-compose.yml`, `Dockerfile`). The converters need no network; as they share the container with
the server, which must reach the tagger, STRING and Flame, outbound traffic should be restricted to those hosts
at the host or proxy level.
