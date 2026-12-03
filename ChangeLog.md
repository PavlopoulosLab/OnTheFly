### 2026-12-01: version 3.0.0
OnTheFly 3.0 is a rewrite that keeps the text-mining part of OnTheFly 2.0.
- R/Shiny is gone: the server is now a Python (FastAPI) application and the web app is written in React and TypeScript. One Docker image (`docker compose up`) contains the web app, the server and all document converters.
- Every supported format (PDF, Office texts, spreadsheets, flat text, XML, images, PostScript, pasted text) is converted to PDF and displayed with pdf.js, keeping the original layout. pdf2htmlEX, unoconv, poppler and ImageMagick are no longer needed; OCR uses OCRmyPDF/Tesseract and PostScript uses Ghostscript.
- Recognised entities (genes/proteins, chemicals, organisms, GO terms, tissues, diseases, environments, phenotypes) are highlighted in the document, with hover popups that link to the relevant databases.
- New sortable entity tables: duplicates (different spellings of the same entity) are grouped with mention counts per spelling and per document, and ambiguous matches are grouped and flagged, with each candidate selectable on its own. Select all / none; gene selection is shared between the tables and the document popups.
- Selected genes are sent to Flame 3.0 (https://flame-enrich.org) through its API, as one merged list or one list per document, and the new Flame workspace opens in a new tab.
- Removed, because Flame 3.0 now takes care of them: functional enrichment (g:Profiler, aGOtool), literature (publication) enrichment and the STRING/STITCH interaction networks.
- New REST API (`/api/...`), documented in README.md and docs/ARCHITECTURE.md.
- Document, Entities and Statistics are parallel tabs of the main area. The entity tables have an "All sources" tab plus one tab per category, sort and look like Flame's tables, select a row with a click, and link every identifier to its source database (Ensembl, PubChem, NCBI Taxonomy, QuickGO, Disease Ontology, MGI, PomBase, OLS; STRING for other proteins); the CSV export includes the links.
- New Statistics tab: summary figures, bar charts of the entity types and of the most frequent terms (by mentions or by documents/sheets, per category), a word cloud, and a heat map of the terms shared by several documents/sheets; charts are selectable, have a table view and download as SVG and CSV.
- Document similarity heatmaps in the Statistics tab: pairwise Jaccard or cosine similarity of the documents/worksheets from the ticked term categories or the selected entities, one heatmap or one per category, clustered or in tab order; clicking a cell lists and selects the shared terms.
- Light and dark mode: light by default, with a Light / Dark / System switch in the header (remembered in the browser, applied before the page is drawn); all colours come from theme variables with dark values, charts and heatmaps have their own dark palette (validated contrast), and the dark theme uses a light-lettered logo.
- OCR is now built in: RapidOCR with PaddleOCR's PP-OCRv6 models replaces OCRmyPDF/Tesseract for images, scanned PDFs and PostScript without text. On gene-rich pathway diagrams it reads 100% of the WikiPathways gene labels (Tesseract as used before: 52%) and 68% of KEGG gene boxes (before: 1.5%); see docs/OCR_BENCHMARK.md. Words keep their spaces and Greek letters, every word is placed exactly over the image (highlights line up), rotated scans are read as displayed, and OCR runs in the sandboxed worker. The Docker image downloads the models at build time.
- Limits raised to 30 documents of up to 50 MB each (storage quota 10 GB by default).
- The image examples are now pathway diagrams from WikiPathways (CC0): DNA damage response (WP707), Cell cycle (WP179), G1 to S cell cycle control (WP45).
- Help and README explain how to work with Excel and the other file types and how to install LibreOffice and Ghostscript.
- Every uploaded file, pasted text and example opens in its own tab. Spreadsheets with several worksheets show one sheet tab per worksheet inside the file's tab; the viewer, the entity tables and the Flame panel can work on one sheet or on the whole workbook.
- Spreadsheets (.xlsx, .xls, .ods) are read directly with python-calamine and rendered one worksheet after another (hidden and empty sheets left out), so LibreOffice Calc is no longer needed; LibreOffice Writer is still used for .doc, .docx, .odt and .rtf.
- The 13 example files in examples/ (PDF, Office text, spreadsheet, text and image examples) are bundled with the app: one click in the Examples menu loads and annotates any of them, the Help page links to each for download and for opening in the app, and links of the form /#/annotate?example=<file> open the app with an example loaded. New endpoints: GET /api/examples, GET /api/examples/{file}, POST /api/examples/{file}/load; new setting ONTHEFLY_EXAMPLES_DIR.
- Extracted terms are shown all together in an "All" tab and separately in one tab per category (genes/proteins, chemicals, organisms, Gene Ontology, tissues, diseases & phenotypes, environments), each with its count.
- Send to Flame: tick any number of documents and worksheets (Select all / none) and send them in one call; Flame opens a single workspace with one list per document/sheet or one merged list.
- Hardening: caps on PDF decompression, on the number of rendered text pages (about 2,000), on table cells and columns, on the size of XML files that are pretty-printed and on JSON request bodies; a storage quota (ONTHEFLY_MAX_STORAGE_MB); a process-wide concurrency limit and a deadline for tagger requests. A document whose PDF can no longer be loaded (e.g. after it expired) is marked as failed instead of hanging.
- Docker: the example files are part of the image; the container runs with no extra privileges (all capabilities dropped, no-new-privileges, init process, process limit). The README recommends restricting the container's outbound network to the tagger, STRING and Flame.
- An organism per document: OnTheFly asks for the organism when documents are added (one for all, or one per document), documents of different organisms can be open together, and each document's organism can be changed later, which re-annotates that document only.
- Flame split in two: each document's (or sheet's) Entities tab has a Send to Flame button for the genes of that tab only, and combining lists from several documents is a separate, global "Gene Lists for Flame" page (#/flame).
- Security hardening: one overall deadline per conversion and cancellation when the client disconnects; per-client limits (6 conversions in flight per address, request rates per 10 minutes, HTTP 429 with Retry-After); cross-site requests refused (Sec-Fetch-Site/Origin) and pasted text accepted as JSON only; security headers with a Content-Security-Policy (inline-script hash), sandboxed and non-cached document PDFs; multi-range requests answered with the whole file (CVE-2025-62727; FastAPI 0.165 / Starlette 1.10); annotation requests capped at 3,000,000 characters (the web app sends long documents in batches); OCR limited to 2 threads, 200 pages and 300 megapixels per document, with model files checked against pinned SHA-256 and never downloaded at run time; pypdf decompression limits during OCR; formula-safe statistics CSV; API docs off by default (ONTHEFLY_API_DOCS); Docker publishes on 127.0.0.1, trusts X-Forwarded-For only from FORWARDED_ALLOW_IPS (default 127.0.0.1) and caps memory and CPUs; Vite 5.4.21.
- "Parameters used" box at the top of the Document, Entities and Statistics views, refreshed after every annotation run: text source (PDF text layer, LibreOffice, OCR…), organism, entity types, annotation time and duration, results and warnings per document or sheet, the tagger and OnTheFly version, and the view's own settings; "Copy as text" for methods sections.
- The left panel (documents and annotation options) can be resized by dragging the divider (double-click resets; arrow keys work too) and hidden with « / shown with »; the layout is remembered. The document zooms with Ctrl/⌘ + mouse wheel and trackpad pinch, around the pointer. The "Parameters used" box is closed by default and, in the Document view, opens over the document instead of pushing it down. A compact layout (smaller header, tabs, legend, toolbar, sidebar sections, table rows and chart cards; the organism sits on the row of the Document/Entities/Statistics tabs) gives the document and tables about 120 px more height, and a Full screen button shows the document, tables or charts on the whole screen. The start screen lists the examples as one-click buttons by file type, and the Examples list on the left is open until the first document is loaded. The organism list in the organism dialog is no longer cut off.
- New home page (the landing page; Home in the menu, #/home): headline and calls to action, an illustration of an annotated page, live figures (entity types, formats, organisms, examples, limits), feature cards, three steps, one-click example cards, Flame 3.0 and privacy/open-source notes, in OnTheFly's green, light and dark.
- Gene Lists for Flame page: choose "Selected genes" or "All recognised genes" (the default when nothing is selected), so documents can be ticked and sent without selecting genes first; ticking a document without genes to send shows a message explaining why.
- Gene Lists for Flame page: an interactive UpSet plot compares the documents' gene sets (genes in exactly / at least these documents); clicking columns adds them as tickable lists ("Intersections to send"), sent like the documents, as separate lists or one merged, non-redundant list.
- OCR warnings: documents read by OCR (images, scanned pages) always show a warning above the document, a note in the Entities and Statistics views, a line in every hover card and an OCR tag on the Gene Lists for Flame page, since their text comes from image recognition.
- Co-occurrence analysis tab: co-occurrence networks at sentence, paragraph or document/abstract level for a sheet, a document or all documents, filtered by entity type, with force-directed, grouped-by-type, circle and concentric layouts, count or Dice link strength, force-directed edge bundling, zoom/pan/drag, a link panel with figures and the evidence sentences grouped by document, and SVG/CSV downloads.
- Co-occurrence networks open in NORMA (entity types as annotation groups) or Arena3D (entity types as layers) through their APIs (POST /api/network/send; settings NORMA_URL, ARENA3D_URL), with the tools' logos.
- Publication-ready figures: an Export… dialog on every chart, heatmap, word cloud, network and UpSet plot, always asking for the format (PNG, JPEG, TIFF, SVG) and the resolution (150–1200 dpi or custom), with the resolution written into PNG/JPEG/TIFF files and an optional transparent background.
- From the literature: articles by PubMed ID, PMC ID, DOI or link, fetched from Europe PMC (full text when open access, else title and abstract); new endpoint POST /api/documents/literature and setting EUROPEPMC_URL.
- Sessions: Save session / Open session… keep and restore documents (PDFs), annotations, organisms, settings and selection in one .onthefly.json file, without annotating again.
- Report: a self-contained HTML report (parameters, summary, entity types, top terms, all entities with database links, gene list) that prints to PDF.
- Download genes (Entities tab): gene symbols, Ensembl protein ids or a TSV table, for the selected or all unambiguous genes.
- Custom terms: the user's own term list, matched in the browser as a "Custom term" category with its own tab, highlights and statistics.
- Compare runs: "Compare…" opens a copy of a document annotated with another organism (sharing the server's PDF).
- Help: "Use OnTheFly from scripts" with Python, R and curl examples of the REST API.
- Co-occurrence significance: every link gets the expected count, PMI/NPMI and a one-sided Fisher exact test with Benjamini–Hochberg FDR q-values; "Links: significant only" (q < 0.05 / 0.01) and −log10 q or NPMI as link strength.
- Typed relations: co-occurrence sentences are classified by trigger words (inhibits, activates, binds, regulates, is associated with, treats, expressed in; passive voice and negation), giving coloured, directed links with arrows, a relation legend/filter, relation badges on the evidence, and relations as NORMA edge types and Arena3D channels.
- Known vs new associations: "Check known associations" looks links up in STRING, DISEASES, TISSUES and JensenLab knowledge (POST /api/network/known; setting JENSENLAB_API_URL); known links show their sources and scores, literature-only links are dashed as possibly new, with a known/new filter and CSV columns.
- Download annotations: BioC XML, BioC JSON, PubTator and BRAT standoff (.zip) with entity types and normalised identifiers.
- Annotated PDF: the original PDF with the highlights as real PDF highlight annotations (POST /api/documents/{id}/annotated-pdf, written by the sandboxed worker).
- Document view: "Export page…" saves the current page with its highlights as PNG, JPEG, TIFF or SVG through the figure export dialog.
- Gene ID mapping: Download genes maps the genes with g:Profiler to Entrez Gene, UniProt or HGNC ids (lists or one table) and to orthologs in another organism (POST /api/genes/map; setting GPROFILER_URL).
- Help: a table comparing OnTheFly 1.0, 2.0 and 3.0, and a shorter Flame 3.0 section. The global Flame page is now called "Gene Lists for Flame".
- Time limits: converting a document stops after 2 minutes (ONTHEFLY_CONVERT_TIMEOUT_S) and annotating it after 2 minutes (ONTHEFLY_ANNOTATE_TIMEOUT_S, new); the document then shows a message and Retry.
- Size limits per type: office documents 10 MB (ONTHEFLY_MAX_OFFICE_MB) and spreadsheets 5 MB (ONTHEFLY_MAX_SPREADSHEET_MB), checked in the browser and on the server.
- Format check before analysis: the browser reads the start of each file and refuses renamed, damaged or password-protected files (with what the file looks like); the server also checks that .docx/.xlsx/.odt/.ods archives contain a document.
- Progress bars: upload (percent sent), conversion and annotation (time against the limit, or part by part for long documents), the known-associations check and gene id mapping.
- New "Add documents" view with one card per input (PDF articles, Word/OpenOffice, spreadsheets and tables, images for OCR, any file, paste text, literature by PubMed/PMC/DOI, open a saved session, examples); files can be dropped anywhere on it, and "+ Add documents" next to the document tabs reopens it. The left panel is regrouped into Documents, Annotation settings and Save and export.
- From the literature: one PubMed ID, PMC ID or DOI at a time, previewed (title, authors, journal, year, abstract, full text or not) before the organism is asked (POST /api/literature/preview). Paste text is the first card, then PDF articles.
- Document tabs have a close button (×); closing a document (also from the document list) asks for confirmation first.
- From the literature: PubMed and PMC searches in Entrez syntax (POST /api/literature/search; settings ENTREZ_URL, NCBI_API_KEY), 10 results per page, one article chosen and previewed before it is added; or one PubMed ID, PMC ID or DOI.
- Larger editors: pasted text and custom terms open in a large pop-up; the literature search has a large view with the results next to the preview; the organism dialog widens for many documents. Pop-ups keep the focus inside, return it when closed, and Escape closes only the top one.
- Arena3Dweb is now called Arena3D throughout.
- The sidebar and entity panel scroll on their own, so the page no longer ends abruptly below the document list.
- The R/Shiny code of OnTheFly 2.0 (server.R, ui.R, global.R, functions*.R, help.R, about.R, install scripts, www/) was removed from the repository; it remains in the git history and in the Docker image pavlopouloslab/onthefly.

### 2022-07-21:
- Fixed a bug that prevented the processing of images with ocrmypdf versions newer than 9.6.xx.
- Changed all calls to the EXTRACT API to HTTPS instead of HTTP.
- The web server version of OnTheFly is now served over HTTPS with SSL/TLS encryption and has a new url, https://bib.fleming.gr:8084/app/onthefly.  The original links have been configured to redirect to the new address.

### 2022-01-19:
- OnTheFly now has a Docker repository, found at: https://hub.docker.com/r/pavlopouloslab/onthefly

### 2021-10-07:
- The OnTheFly2.0 paper has been published in Nucleic Acids Research Genomics and Bioinformatics!!!!!  The reference to the paper has been added to the OnTheFly2.0 GUI.
- Fixed the title and text in the STITCH "Connection Error" message to properly reference STITCH, instead of STRING.

### 2021-09-15:
- KEGG recently changed its API in the visualization of pathways, with regards to how genes/proteins are highlighted and colored. We have updated OnTheFly to reflect these changes.

### 2021-09-08:
- Added a new tab in the "Help" panel, called "Version History". This tab presents a change log (this text), detailing all changes and updates implemented in OnTheFly2.0.
- Added support for XML documents. XML files are now read natively, and parsed successfully. However, their visualization is rather plain, without any syntax highlighting for the XML tags.
- Publication enrichment now returns the full reference for each paper (Authors, year, title, journal, volume, issue and pages information).
- As part of the above, OnTheFly2.0 now also requires the installation and use of the "jsonlite" library for local use. The library has been added in the "install_libraries.R" script and in the GitHub README.md file.
- In addition, the Publication enrichment results table can now be sorted based on publication year, through a new column named "Publication year".
- Improved the status checks in all HTTP requests, to fix crashes caused by complications in the user's DNS settings (exceeding timeouts, failure to resolve domain names etc).


### 2021-07-22:
- Added status checks in all HTTP requests (g:Profiler, aGOtool, STRING and STITCH). Now, if a web service is unavailable or returns errors, an informative message appears and the tool no longer crashes.
- Added code to set the default repository in "install_libraries.R". This way, the script can be run "as-is" through Rscript without having to manually set the CRAN mirror.
- Cleaned up ui.R, server.R and global.R from obsolete (commented out) code.
- Reverted g:Profiler to its default Ensembl version, as the "missing" GO associations for mouse, rat etc re-emerged in the latest Ensembl update.
- Corrected a few typos in README.md.

### 2021-05-31:
- Re-wrote the API requests used in the STRING and STITCH networks
- Corrected the name of one of the authors in README.md, ui.R and about.R
- Configured g:Profiler to use Ensembl version 102, until version 104 is released (Ensembl 103 has some errors, and it is missing GO data for mouse, rat, and a number of other organisms)

### 2021-05-13:
- OnTheFly2.0 is LIVE! A downloadable version can be found in https://github.com/PavlopoulosLab/OnTheFly.  The web server is accessible through http://bib.fleming.gr:3838/OnTheFly/ or http://onthefly.pavlopouloslab.info.
