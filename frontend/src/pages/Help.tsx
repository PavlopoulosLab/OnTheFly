// User guide. Limits and available converters come from the server configuration when it is loaded.
import { CATEGORIES } from '../categories'
import { exampleHref } from '../components/examples'
import { asset, DEFAULT_FLAME_URL } from '../components/Header'
import { hrefOf, scrollToId } from '../components/route'
import type { AppConfig, ExampleFile, Organism } from '../types'
import ApiScripts from './ApiScripts'
import ExamplesSection from './ExamplesSection'
import FileTypesSection from './FileTypesSection'
import FlameSection from './FlameSection'
import VersionsSection from './VersionsSection'
import { ExtLink, FlameCitations, OnTheFlyCitations, Section } from './helpParts'
import { CategoriesSection, FormatsSection } from './ReferenceSections'

interface HelpProps {
  config: AppConfig | null
  organisms: Organism[]
  /** Bundled examples from the server; null while not loaded. */
  examples: ExampleFile[] | null
}

/** Category groups (entity-table tabs) in CATEGORIES order. */
const CATEGORY_GROUPS = [...new Set(CATEGORIES.map((c) => c.group))]

const SECTIONS = [
  { id: 'help-overview', title: 'What OnTheFly does' },
  { id: 'help-versions', title: 'OnTheFly 1.0, 2.0 and 3.0 compared' },
  { id: 'help-flame', title: 'Functional enrichment with Flame 3.0' },
  { id: 'help-formats', title: 'Supported formats and limits' },
  { id: 'help-filetypes', title: 'Working with Excel and other file types (and installing converters)' },
  { id: 'help-examples', title: 'Example files' },
  { id: 'help-steps', title: 'Step by step' },
  { id: 'help-documents', title: 'Documents, tabs and sheets' },
  { id: 'help-viewer', title: 'Reading an annotated document' },
  { id: 'help-categories', title: 'Entity types, colours and databases' },
  { id: 'help-tables', title: 'Entity tables: tabs, duplicates and ambiguous matches' },
  { id: 'help-stats', title: 'Statistics: frequencies, bar charts and word cloud' },
  { id: 'help-similarity', title: 'How similar are the documents? (similarity heatmaps)' },
  { id: 'help-network', title: 'Co-occurrence analysis (networks)' },
  { id: 'help-selection', title: 'Selecting genes and other entities' },
  { id: 'help-send', title: 'Sending genes to Flame (one or many documents)' },
  { id: 'help-sessions', title: 'Sessions, reports and gene lists' },
  { id: 'help-api', title: 'Use OnTheFly from scripts (REST API)' },
  { id: 'help-privacy', title: 'Privacy and fair use' },
  { id: 'help-cite', title: 'How to cite' },
]

export default function Help({ config, organisms, examples }: HelpProps) {
  const flameUrl = config?.flameUrl || DEFAULT_FLAME_URL
  const flameHost = flameUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')
  const taggerUrl = config?.taggerUrl || 'https://tagger.jensenlab.org'
  const notInFlame = organisms.filter((o) => !o.inFlame).length
  const retention = config?.retentionHours ?? 24
  const retentionText = retention === 1 ? '1 hour' : `${retention.toLocaleString()} hours`

  return (
    <article className="doc-page help-page">
      <header className="doc-hero">
        <h1>OnTheFly help</h1>
        <p className="lead">
          OnTheFly finds genes, proteins, chemicals, diseases and other biological entities in your documents, shows them
          highlighted in the original layout, lists them in tables, and sends the genes you select to{' '}
          <strong>Flame 3.0</strong>, which takes care of the functional enrichment analysis.
        </p>
      </header>

      <nav className="doc-toc" aria-label="On this page">
        <h2>On this page</h2>
        <ol>
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={hrefOf('help')}
                onClick={(e) => {
                  e.preventDefault()
                  scrollToId(s.id)
                }}
              >
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <Section id="help-overview" title="What OnTheFly does">
        <p>
          OnTheFly is a text-mining web application for biomedical documents. It recognises biological entities with the
          JensenLab tagger (the named entity recognition engine behind{' '}
          <ExtLink href="https://extract.jensenlab.org/">EXTRACT</ExtLink>), so that you can quickly collect the genes
          and other terms that a paper, report or table mentions, together with their database identifiers.
        </p>
        <ul>
          <li>
            Upload articles and other files (PDF, Word, Excel, OpenOffice/LibreOffice, RTF, text, tables, XML, images,
            PostScript), paste text, or open one of the bundled{' '}
            <a
              href={hrefOf('help')}
              onClick={(e) => {
                e.preventDefault()
                scrollToId('help-examples')
              }}
            >
              example files
            </a>
            . Every file is shown in its own tab, and every worksheet of a spreadsheet in its own sheet tab.
          </li>
          <li>Read each document in its original layout with the recognised entities highlighted; hover over a highlight to see what it is and to open it in databases.</li>
          <li>
            Review the entities in sortable tables: all of them together in one table, or one tab per entity type
            (genes/proteins, chemicals, diseases…). Repeated mentions and ambiguous matches are grouped.
          </li>
          <li>
            Select genes/proteins and send them with one click to Flame 3.0 for enrichment and further analysis, from
            one document or from many documents and sheets at once.
          </li>
        </ul>
        <p className="notice notice-info">
          OnTheFly 3.0 concentrates on text mining. The functional enrichment, literature enrichment and interaction
          networks of OnTheFly 2.0 have moved to <strong>Flame 3.0</strong>, which does all of this and much more.
        </p>
      </Section>

      <VersionsSection />

      <FlameSection flameUrl={flameUrl} />

      <FormatsSection config={config} />

      <FileTypesSection config={config} />

      <ExamplesSection examples={examples} config={config} />

      <Section id="help-steps" title="Step by step">
        <ol className="steps-list">
          <li>
            <strong>Choose the entity types</strong> under <em>Annotation settings</em> in the left panel (all are selected by default).
          </li>
          <li>
            <strong>Add documents</strong> with the cards of the <em>Add documents</em> view (the start screen, or{' '}
            <em>+ Add documents</em> next to the document tabs and in the left panel): <em>PDF articles</em>,{' '}
            <em>Word and OpenOffice</em>, <em>Spreadsheets and tables</em>, <em>Images (OCR)</em>, <em>Any supported
            file</em>, <em>Paste text</em>, <em>From the literature</em> (PubMed, PMC, DOI), <em>Open a saved
            session</em> and <em>Examples</em> (try{' '}
            <a href={exampleHref('excel_multi_sheet.xlsx')}>the Excel example with several sheets</a>). Each file
            becomes a document with its own tab. The document list shows the progress of each file; if the server cannot
            convert a file, it shows why.
          </li>
          <li>
            <strong>Choose the organism of the new documents.</strong> Before documents are added, OnTheFly asks which
            organism's genes/proteins to recognise in them: one organism for all of them, or, with{' '}
            <em>Choose the organism for each document separately</em>, one each. Type a species, common name or NCBI
            taxonomy id to find it{organisms.length > 0 && <> ({organisms.length} organisms are listed)</>}. Organisms
            that Flame 3.0 does not support are marked <span className="tag tag-warn">not in Flame</span>
            {notInFlame > 0 && <> ({notInFlame} at present)</>}. Documents of different organisms can be open together;
            the organism under <em>Annotation settings</em> is only the one proposed for new documents.
          </li>
          <li>
            <strong>Change a document's organism</strong> at any time with <em>Change organism…</em>, at the right of
            the <em>Document</em> / <em>Entities</em> / <em>Statistics</em> tabs (or <em>Change</em> next to the
            organism in the document list). Only that document
            is annotated again.
          </li>
          <li>
            <strong>Annotation is automatic</strong>: as soon as a document is displayed, its text is sent to the tagger.
            The document list shows the status (<em>Annotating…</em>, the number of matches, or an error with a{' '}
            <em>Retry</em> button).
          </li>
          <li>
            <strong>Read the document</strong>: switch between documents with the tabs above the viewer, and between
            the sheets of a spreadsheet with the sheet tabs below them. Highlights are coloured by entity type; hover
            over one for details and database links.
          </li>
          <li>
            <strong>Close a document</strong> with the <strong>×</strong> on its tab (or in the document list). OnTheFly
            asks first; closing removes the document and its annotations, and deletes it on the server.
          </li>
          <li>
            <strong>Make room for the document.</strong> Drag the divider between the left panel and the document to
            make the panel narrower or wider (double-click it to reset), or click <strong>«</strong> on the divider to
            hide the left panel completely and <strong>»</strong> to bring it back. Zoom the pages with{' '}
            <em>−</em> / <em>+</em> / <em>Fit</em>, or hold <kbd>Ctrl</kbd> (<kbd>⌘</kbd> on a Mac) and turn the mouse
            wheel, or pinch on a trackpad: the document zooms around the pointer. The browser remembers the panel's
            width and whether it is hidden. <em>Full screen</em> (at the right of the <em>Document</em> /{' '}
            <em>Entities</em> / <em>Statistics</em> tabs) shows the document, the tables or the charts on the whole
            screen; <kbd>Esc</kbd> returns.
          </li>
          <li>
            <strong>Review the entities</strong> in the <em>Entities</em> tab, next to the <em>Document</em> tab above the
            viewer, for the current sheet, the current document or all documents. The <em>All sources</em> tab lists
            every term; the other tabs list one entity type each (genes/proteins, chemicals, diseases…). Sort by any
            column (as in Flame), search, click a row to select it, and click the number of mentions to jump back to the
            document at that mention. Every identifier links to the database it comes from.{' '}
            <em>Download CSV</em> saves the current tab.
          </li>
          <li>
            <strong>Look at the statistics</strong> in the <em>Statistics</em> tab: bar charts of the entity types and
            of the most frequent terms, a word cloud, the terms shared by several documents, and heat maps of how
            similar the documents are, for the term categories you choose.
          </li>
          <li>
            <strong>Explore co-occurrences</strong> in the <em>Co-occurrence analysis</em> tab: which terms occur together in the same
            sentence, paragraph or document/abstract, with several layouts and the sentences behind every link.
          </li>
          <li>
            <strong>Send genes to Flame 3.0</strong>: in a document's <em>Entities</em> tab, <em>Send to Flame</em> sends
            the genes of that document or sheet (the selected ones, or all recognised genes if none is selected). To
            combine several documents, open <a href={hrefOf('flame')}>Gene Lists for Flame</a> in the header, tick the documents
            and sheets whose selected genes you want, and send them all in one go.
          </li>
          <li>
            <strong>Changed the entity types?</strong> Click <em>Re-annotate</em> to annotate all documents again with
            them (each keeps its own organism).
          </li>
          <li>
            <strong>Check the parameters used.</strong> Each view (<em>Document</em>, <em>Entities</em>,{' '}
            <em>Statistics</em>) starts with a <em>Parameters used</em> box, updated after every annotation run: for
            each document or sheet in the view, how its text was obtained (PDF text layer, LibreOffice, OCR…), the
            organism, the entity types, when it was annotated and how long it took, and the results (matches, distinct
            entities, ambiguous matches, warnings); then the tagger and the OnTheFly version, and the settings of the
            view itself (scope, category tab, search and sorting, chart and heatmap options). <em>Copy as text</em>{' '}
            copies it all, e.g. for the methods section of a paper. The box is closed at first: click it (or <em>Show</em>) to open it and <em>Hide</em> to close it again; each view remembers your choice.
          </li>
          <li>
            <strong>Light or dark?</strong> OnTheFly opens in the light theme. The button at the top right switches
            between <em>Light</em>, <em>Dark</em> and <em>System</em> (follows your computer's setting); your choice is
            remembered in this browser. Document
            pages stay white, like paper, so that the highlights keep their colours; charts and heat maps use colours
            chosen for each theme, and their SVG downloads look as on screen.
          </li>
        </ol>
      </Section>

      <Section id="help-documents" title="Documents, tabs and sheets">
        <ul>
          <li>
            <strong>From the literature.</strong> In the <em>From the literature</em> card, choose{' '}
            <em>PubMed</em> or <em>PMC</em> and type a query in Entrez syntax (e.g.{' '}
            <code>TP53[ti] AND MDM2[ti] AND 2020:2024[dp]</code>; <code>[au]</code> author, <code>open access[filter]</code>{' '}
            in PMC), then pick <strong>one</strong> article from the results (10 per page, with Previous/Next). Or choose{' '}
            <em>ID / DOI</em> and enter one PubMed ID (e.g. 28630039), PMC ID (e.g. PMC5476803), DOI or article link. The
            chosen article is previewed: title, authors, journal, year, abstract and whether the full text is available.
            If it is the right one, click <em>Add this article…</em> and choose its organism. The server
            fetches the article from <ExtLink href="https://europepmc.org">Europe PMC</ExtLink>: the full text (title,
            abstract, sections, figure and table captions, without the references) when it is open access, otherwise the
            title and abstract, with a note saying so. It opens like any other document.
          </li>
          <li>
            <strong>Compare runs.</strong> <em>Compare…</em> next to a document's organism in the document list opens a
            copy of it, in a new tab, annotated with another organism (for example the human and the mouse genes of the
            same paper). The copy shares the converted PDF, so nothing is uploaded again. See the differences in the
            Entities tab with <em>All documents</em>, in the similarity heatmaps, in the Co-occurrence analysis tab, or in the UpSet plot
            of the Gene Lists for Flame page.
          </li>
          <li>
            <strong>Every document has its own tab</strong> above the viewer: each uploaded file, each piece of pasted
            text and each example. Click a tab (or use the arrow keys on a focused tab) to switch; the document list on
            the left shows the same documents with their status, and the × button removes one. Up to{' '}
            {config?.maxFiles ?? 30} documents can be open at a time.
          </li>
          <li>
            <strong>Spreadsheets have sheet tabs.</strong> For an Excel or LibreOffice workbook (<code>.xlsx</code>,{' '}
            <code>.xls</code>, <code>.ods</code>) every worksheet appears as its own tab under the document tab, next to{' '}
            <em>All sheets</em>, which shows the whole workbook. Hidden and empty sheets are left out; a workbook with
            a single sheet shows just its name.
          </li>
          <li>
            Each sheet keeps its own highlights: the colour legend counts the terms of the sheet shown, and the entity
            table in the <em>Entities</em> tab can be limited to <em>This sheet</em>. Choosing a sheet tab switches the entity table to that sheet
            (unless it shows all documents). Clicking a mention in the table opens the right document and, if needed,
            the sheet that contains it (and switches to the <em>Document</em> tab).
          </li>
          <li>
            Annotation runs separately for every document, so documents can be added while others are still being
            annotated.
          </li>
          <li>
            If a document can no longer be displayed (for example because it was deleted from the server after{' '}
            {retentionText}), its entry shows the reason with <em>Retry</em> and <em>remove it</em>: remove it and add
            the file again.
          </li>
        </ul>
      </Section>

      <Section id="help-viewer" title="Reading an annotated document">
        <ul>
          <li>The document is shown page by page as in the original file; recognised terms are highlighted in the colour of their entity type.</li>
          <li>
            <strong>Hover over a highlight</strong> (or move to it with the keyboard) to open a card with the entity’s
            name, type, description and identifier, and links to databases such as STRING, UniProt, PubChem or the
            Disease Ontology. The card stays open while the pointer is on it, so that its links can be clicked. Genes and
            proteins can be selected directly in the card.
          </li>
          <li>
            The <strong>colour legend</strong> above the document shows how many terms of each type the current document
            (or sheet) contains. Click an item to hide or show those highlights; <em>Show all</em> brings them all back.
          </li>
          <li>When a text matches more than one entity (for example a gene and a disease of the same name), its card lists every candidate.</li>
          <li>
            <strong>Keyboard:</strong> press <kbd>Tab</kbd> to move into the document, then the left/right arrow keys
            (or <kbd>N</kbd> / <kbd>P</kbd>) go to the next or previous highlight, <kbd>Home</kbd> / <kbd>End</kbd> to
            the first or last one; <kbd>Enter</kbd> opens its card and <kbd>Escape</kbd> closes it.
          </li>
          <li>
            <strong>Annotated PDF</strong> (toolbar) downloads the original PDF with every highlight embedded as a real
            PDF highlight annotation, in its entity type's colour, with the term, type and database identifier as the
            annotation's note. It opens in any PDF reader (Acrobat, Preview, Zotero…) and can be shared. Hidden entity
            types (colour legend) are left out.
          </li>
          <li>
            <strong>Export page…</strong> saves the page you are looking at, with its highlights, as a figure (PNG, JPEG,
            TIFF or SVG) through the same export dialog as the charts, at the resolution you choose; the page keeps its
            real size.
          </li>
        </ul>
      </Section>

      <CategoriesSection />

      <Section id="help-tables" title="Entity tables: tabs, duplicates and ambiguous matches">
        <ul>
          <li>
            <strong>Document and Entities side by side.</strong> Above the viewer, the <em>Document</em> tab shows the
            annotated document and the <em>Entities</em> tab (with the number of distinct entities) shows the tables and
            the Flame panel. Switching between them keeps your place in the document.
          </li>
          <li>
            <strong>All terms together, and one tab per type.</strong> The <em>All sources</em> tab lists every term found, of
            every type, in one table. Next to it there is one tab for each type of entity that was found, with the
            number of terms in brackets: {CATEGORY_GROUPS.join(', ')}. Every tab is the same sortable table, limited to
            its type; tabs without terms are not shown. <em>Select all</em>, <em>Select none</em> and{' '}
            <em>Download CSV</em> act on the rows of the current tab (after the search).
          </li>
          <li>
            <strong>Scope.</strong> Above the table, choose whose terms are listed: <em>This sheet</em> (when a sheet of
            a spreadsheet is shown), <em>This document</em> or <em>All documents</em>. With all documents, a{' '}
            <em>Documents</em> column shows in which documents each term occurs.
          </li>
          <li>
            <strong>Duplicates are grouped.</strong> A term mentioned many times, or written in different ways that point
            to the same entity (“p53” and “TP53”), is one row. The row shows each written form with its count (for
            example “p53 ×3, TP53 ×1”) and the total number of mentions. Clicking the number of mentions shows the
            mentions in the document one after the other.
          </li>
          <li>
            <strong>Sortable like Flame’s tables.</strong> Click a column header to sort (▲ ascending, ▼ descending;
            numbers start with the largest); click it again to reverse. Click anywhere on a row to select or deselect it.
          </li>
          <li>
            <strong>Every identifier is a link</strong> to the database that defines it: Ensembl for Ensembl protein ids
            (STRING for other proteins), PubChem for compounds, NCBI Taxonomy for organisms, QuickGO for GO terms, the
            Disease Ontology for diseases, MGI for mammalian phenotypes and OLS for the other ontologies. Further
            databases are linked next to it, and the CSV download includes the link of every identifier.
          </li>
          <li>
            <strong>Ambiguous matches are grouped and flagged.</strong> When a text matches several entities (for example
            “COX-2”, which can stand for more than one protein), its mentions form one row marked as ambiguous. Expand the
            row to see each candidate with its own identifier and links, and select the right one(s) individually.
          </li>
        </ul>
      </Section>

      <Section id="help-stats" title="Statistics: frequencies, bar charts and word cloud">
        <p>
          The <em>Statistics</em> tab, next to <em>Document</em> and <em>Entities</em>, summarises the terms found, for
          the current sheet, the current document or all documents (the same choice as in the <em>Entities</em> tab).
          The counts are those of the entity table: one entity per row, with repeated mentions and synonyms merged.
        </p>
        <ul>
          <li>
            <strong>Summary figures</strong>: distinct entities, mentions, genes/proteins, terms mentioned more than
            once, ambiguous matches, and the number of documents/sheets with entities.
          </li>
          <li>
            <strong>Entity types</strong>: a bar chart of the number of distinct entities of each type (genes/proteins,
            chemicals, diseases…).
          </li>
          <li>
            <strong>Most frequent terms</strong>: the top 10, 20, 30 or 50 terms as ranked bars, by number of mentions
            or, across documents and sheets, by the number of documents/sheets they occur in. Each bar is tagged with
            the entity type. Use the <em>All sources</em> / per-type tabs above it to rank one type only, e.g. the most
            frequent genes or diseases.
          </li>
          <li>
            <strong>Word cloud</strong> of the 80 most frequent terms of the chosen tab: the larger and stronger in colour a word,
            the more often it is mentioned.
          </li>
          <li>
            <strong>Terms shared by documents</strong> (with <em>All documents</em> and two or more documents or
            sheets): a heat map of the most mentioned terms that occur in more than one document/sheet, with the number
            of mentions in each.
          </li>
          <li>
            Hover over a bar, word or cell for details. <strong>Click a bar or a word to select that entity</strong>{' '}
            (for example the most frequent genes, to send them to Flame); ambiguous terms are chosen in the{' '}
            <em>Entities</em> tab.
          </li>
          <li>
            Every chart has a <em>Table</em> button (the same data as a table), and downloads as <em>SVG</em> (for
            figures and slides) and <em>CSV</em> (for spreadsheets).
          </li>
        </ul>
      </Section>

      <Section id="help-similarity" title="How similar are the documents? (similarity heatmaps)">
        <p>
          The <em>Document similarity</em> card of the <em>Statistics</em> tab compares every pair of documents (and,
          for workbooks, every worksheet) by the terms they contain, and shows the result as a heat map: one row and one
          column per document; the stronger the blue of a cell, the more similar the two documents. Use <em>All documents</em> above to
          compare different files, or show a single workbook to compare its sheets.
        </p>
        <ul>
          <li>
            <strong>Choose the term categories</strong> with the check boxes, e.g. only genes/proteins, or genes and
            diseases. Tick <em>Only the selected entities</em> to compare the documents on the entities you have
            selected. The heat map is recomputed as soon as you change the categories or the selection.
          </li>
          <li>
            <strong>Measure</strong>: <em>Jaccard</em> is the share of distinct terms two documents have in common
            (shared terms ÷ all terms of the two; how often a term is mentioned does not matter). <em>Cosine</em> also
            takes the number of mentions into account, so two documents that discuss the same terms equally often score
            high.
          </li>
          <li>
            <strong>One heat map or one per category</strong>: compare the documents on all ticked categories at once,
            or side by side for each category (genes, chemicals, diseases…), which shows, for instance, that two papers
            study different genes but the same diseases. All heat maps share one colour scale.
          </li>
          <li>
            <strong>Order</strong>: <em>similar documents together</em> clusters the documents (average-linkage
            hierarchical clustering), so groups of related documents form blocks of strong colour; <em>as opened</em> keeps the tab
            order. For workbooks, <em>Compare</em> chooses between each worksheet and whole files.
          </li>
          <li>
            The colours run from no shared term (light grey, “–”) to the most similar pair shown (dark blue), so that
            small differences remain visible (in the dark theme the scale runs from dark to bright blue); the exact values are in the cells, the tooltips, the table view and the
            CSV download. The grey diagonal compares a document with itself.
          </li>
          <li>
            <strong>Click a cell</strong> to list the terms the two documents share, most mentioned first, and select
            them with one button, e.g. to send the genes two papers have in common to Flame.
          </li>
        </ul>
      </Section>

      <Section id="help-network" title="Co-occurrence analysis (networks)">
        <p>
          The <em>Co-occurrence analysis</em> tab (next to <em>Statistics</em>) draws the terms of the current sheet, document or all
          documents as a network: two terms are linked when they occur together.
        </p>
        <ul>
          <li>
            <strong>Co-occurrence unit:</strong> <em>Sentence</em> (the same sentence; in tables the same row),{' '}
            <em>Paragraph</em>, or <em>Document / abstract</em>: the same document or sheet, as in abstract-based text
            mining. With <em>All documents</em> and abstracts fetched from PubMed, this links terms that are mentioned in
            the same abstracts.
          </li>
          <li>
            <strong>Entity types:</strong> tick the types to show (e.g. genes and diseases only, or <em>Genes only</em>);
            the network is rebuilt from them.
          </li>
          <li>
            <strong>Layouts:</strong> force-directed, grouped by entity type (each type in its own cluster), a circle
            ordered by type, or concentric rings with the best-connected terms in the middle.
          </li>
          <li>
            <strong>Options:</strong> the number of terms (the most mentioned), the minimum number of co-occurrences for
            a link, the link strength (number of co-occurrences, or the Dice coefficient 2·both/(A+B), which corrects for
            very frequent terms), node size (mentions or links) and labels.
          </li>
          <li>
            <strong>Edge bundling</strong> (<em>light</em> or <em>strong</em>) draws similar links together as smooth
            bundles (force-directed edge bundling, Holten &amp; van Wijk 2009), which makes dense networks readable. Links
            of a term you drag are drawn straight until you drop it.
          </li>
          <li>
            <strong>Open in NORMA or Arena3D.</strong> The <em>NORMA</em> and <em>Arena3D</em> buttons send the
            network on screen (its terms, links and weights) to these network viewers of our lab, through their APIs, and
            open it in a new tab. The entity types become NORMA annotation groups, drawn as hulls, and Arena3D layers
            of a 3D multilayer network. The links work for 24 hours (NORMA) and 1 hour (Arena3D); in Arena3D,
            confirm the import with <em>Load</em>.
          </li>
          <li>
            <strong>Explore:</strong> scroll to zoom, drag the background to pan, drag a term to move it. Hover a term to
            highlight its neighbours; click it to list its strongest partners and select it; click a link (or a partner)
            for its details: the two terms with their types, how often they occur together, the Dice coefficient, each
            term's mentions and links, buttons to select both or show them in the document, and the evidence grouped by
            document: each sentence with its page, trimmed to the context around the two highlighted terms.{' '}
            <em>Export…</em> and <em>CSV</em> download the picture and the links.
          </li>
          <li>
            <strong>Significance.</strong> Frequent terms co-occur often by chance, so every link is also tested: the
            one-sided Fisher exact (hypergeometric) test asks whether the two terms share more units (sentences,
            paragraphs or documents) than expected from how common each one is, and the p-values are corrected with the
            Benjamini–Hochberg false discovery rate (q) for every pair of the terms shown, including pairs that never
            occur together. The link panel shows the observed and
            expected counts, the pointwise mutual information (PMI, and normalised NPMI from −1 to 1), p and q.{' '}
            <em>Links: significant only (q &lt; 0.05 or 0.01)</em> keeps the links that are unlikely to be chance, and
            the link strength can be the significance (−log<sub>10</sub> q) or NPMI. Report the unit, the filter and the
            correction with the network (they are in <em>Parameters used</em> and in the CSV).
          </li>
          <li>
            <strong>Typed relations.</strong> In sentence and paragraph units each co-occurrence is classified by the
            trigger words between the two terms: <em>inhibits</em> (inhibit, suppress, block, downregulate…),{' '}
            <em>activates</em> (activate, induce, upregulate, promote…), <em>binds</em> (bind, interact, complex…),{' '}
            <em>regulates</em>, <em>is associated with</em> (associated, linked, correlated, risk…),{' '}
            <em>treats</em> and <em>expressed in</em>. Passive sentences (“A is inhibited by B”) reverse the direction
            and so do “induced by”, “X inhibitor Y”, “target of” and “depends on”; negations (“does not inhibit”) are
            counted apart, and changes in a context (“increased in sepsis”) or words in another sentence are not
            counted as relations. Each link takes its most frequent relation: it is
            coloured by it and drawn with an arrow when the relation is directed; the legend hides or shows each
            relation, and the evidence lists the relation of each sentence. This is a rule-based method: check the
            evidence before relying on a relation.
          </li>
          <li>
            <strong>Known or new?</strong> <em>Check known associations</em> looks up every link between unambiguous
            terms in curated and experimental databases: STRING interactions (gene–gene, combined score ≥ 0.4), DISEASES
            (gene–disease) and TISSUES (gene–tissue), knowledge and experiments channels, and JensenLab's knowledge
            channel for drugs (chemical–gene, chemical–disease). Their text-mining channels are not used, since they come
            from the literature itself. Known links are counted and shown in the link panel with their source and score;
            links that are not in the databases are drawn dashed as <em>possibly new</em>, and <em>Show</em> keeps only
            known or only possibly-new links. Pairs of other types (e.g. disease–tissue) cannot be checked.
          </li>
        </ul>
      </Section>

      <Section id="help-selection" title="Selecting genes and other entities">
        <ul>
          <li>
            Tick the check box of a row, use <em>Select all</em> / <em>Select none</em> for the rows of the current tab,
            or select genes in the hover cards of the document.
          </li>
          <li>
            <strong>One selection for everything.</strong> The selection is shared by all tabs, all documents and
            sheets, the tables and the hover cards: a gene selected in one document is selected wherever it occurs.
            Switching tabs, documents or scope never loses it. The table shows how many selected terms are not in the
            current view, and <em>Clear whole selection</em> deselects everything at once.
          </li>
          <li>
            Candidates of ambiguous rows are <strong>not</strong> selected by <em>Select all</em> unless you tick{' '}
            <em>Include ambiguous candidates in Select all</em>, so that a doubtful match is never sent by accident.
          </li>
          <li>Only genes/proteins are sent to Flame; the other entity types can be selected and exported as CSV.</li>
        </ul>
      </Section>

      <Section id="help-send" title="Sending genes to Flame (one or many documents)">
        <div className="send-intro">
          <img src={asset('flame-logo-small.png')} alt="" width={32} height={48} />
          <p>
            <strong>Flame 3.0 does the functional enrichment.</strong> OnTheFly collects the genes; one click hands
            them to Flame, which opens them in a new workspace where enrichment, networks and all of its other analyses
            are available.
          </p>
        </div>
        <h3>One document or sheet</h3>
        <p>
          Open its <em>Entities</em> tab and click <em>Send to Flame</em>. One list is sent, named after the document
          (or “file › sheet”), for the document's organism: the genes you selected in this tab, or, if none is
          selected, all genes/proteins recognised there unambiguously.
        </p>
        <h3>
          Several documents together: <a href={hrefOf('flame')}>Gene Lists for Flame</a>
        </h3>
        <p>Combining lists from several files is a separate page, opened with <em>Gene Lists for Flame</em> in the header.</p>
        <ol>
          <li>
            Under <em>Genes to send</em>, choose <em>Selected genes</em> (the genes/proteins you selected in the tables,
            hover cards or charts) or <em>All recognised genes</em> (every gene recognised unambiguously in each
            document). With nothing selected, all recognised genes are used.
          </li>
          <li>
            On the <a href={hrefOf('flame')}>Gene Lists for Flame</a> page every annotated document (and every sheet of a
            workbook) is listed with the number of genes it would send; a document without any shows a short
            message explaining why when you tick it.{' '}
            <strong>Tick one or many</strong> of them, or use <em>Select all</em> / <em>Select none</em>.
          </li>
          <li>
            <strong>Compare the documents</strong> in the UpSet plot above the list (shown for two or more documents):
            one row per document/sheet, one column per combination of documents, its bar counting the genes found in{' '}
            <em>exactly these documents</em> (and no other) or <em>at least these documents</em>. Hover a column for
            its genes; click one or more columns to add them as lists under <em>Intersections to send</em>, each with a
            tick box. <em>Send only the intersections</em> unticks the documents.
          </li>
          <li>
            Choose the gene lists: <em>One list per ticked document/sheet</em> (each list named after its document,
            or “file › sheet”, holding only the selected genes found there) or <em>One merged list</em> (all selected
            genes of the ticked documents/sheets together, without duplicates).
          </li>
          <li>
            Click the send button. All ticked documents and sheets are sent <strong>in one go</strong>: Flame creates{' '}
            <strong>one workspace</strong> holding all the lists and opens it in a new tab, so the lists can be
            analysed and compared side by side. Flame recognises the identifiers itself.
          </li>
        </ol>
        <p>
          Flame analyses one organism at a time, so the documents are grouped by their organism and you send the
          documents of one organism at a time. Organisms marked <span className="tag tag-warn">not in Flame</span> can be annotated,
          but their genes cannot be sent.
        </p>
      </Section>

      <Section id="help-sessions" title="Sessions, reports and gene lists">
        <ul>
          <li>
            <strong>Publication-ready figures.</strong> Every chart, heatmap, word cloud, the co-occurrence network and
            the UpSet plot has an <em>Export…</em> button. It always asks for the format — PNG, JPEG, TIFF or SVG
            (vector) — and the resolution (150, 300, 600 or 1200 dpi, or your own), shows the resulting size in pixels,
            inches and millimetres, and can use a transparent background (PNG, TIFF, SVG). The resolution is written into
            the PNG, JPEG and TIFF files, so layout programs and journals read the right print size. TIFF files are
            uncompressed (large at high resolution). The network is exported as it is on screen (zoom, layout, bundles).
          </li>
          <li>
            <strong>Save session</strong> (<em>Save and export</em> in the left panel) saves everything in one file (<code>.onthefly.json</code>):
            the documents' PDFs, page texts and annotations, each document's organism, the annotation settings, the
            selection and the gene names. <strong>Open session…</strong> reopens it later, also after the server has
            deleted the documents: the PDFs are uploaded again and the saved annotations are reused, so nothing is
            annotated again. The file holds your documents, so keep it as private as they are.
          </li>
          <li>
            <strong>Report</strong> downloads a self-contained HTML report: the parameters used, a summary per document,
            the entity types, the most frequent terms, all entities with links to their databases and the gene list. It
            opens offline in any browser and prints to PDF (e.g. as supplementary material).
          </li>
          <li>
            <strong>Download genes</strong> (Entities tab) saves the selected genes, or all unambiguous genes when none
            is selected, as gene symbols, as Ensembl protein ids (one per line, for other enrichment tools) or as a
            table (symbol, Ensembl id, description, mentions, documents).
          </li>
          <li>
            <strong>Other gene identifiers and orthologs.</strong> The same menu maps the genes with{' '}
            <ExtLink href="https://biit.cs.ut.ee/gprofiler/convert">g:Profiler</ExtLink> to Entrez Gene ids, UniProt
            (Swiss-Prot) accessions or HGNC ids (human genes), as lists or as one table with all ids. <em>Orthologs in</em>{' '}
            (mouse, rat, zebrafish, fly, worm, yeast, human…) lists each gene with its ortholog's symbol and Ensembl id, so
            a human and a mouse run can be compared gene for gene. Genes are mapped one organism at a time (the organism
            with most genes in the list); their Ensembl protein ids are sent to g:Profiler.
          </li>
          <li>
            <strong>Download annotations</strong> (Entities tab) saves every match of the document, or of all documents,
            with its entity type and database identifier in standard text-mining formats, for NLP pipelines and training
            data: <em>BioC XML</em> and <em>BioC JSON</em> (one passage per page), <em>PubTator</em> (title, text and
            tab-separated annotations) and <em>BRAT standoff</em> (a .zip with a .txt and .ann file per document and an{' '}
            <code>annotation.conf</code>). Identifiers are written as STRING:taxid.ENSP, PubChem:CID, NCBITaxon:…, GO:…,
            DOID:…, BTO:… and so on; ambiguous matches keep all their candidates.
          </li>
          <li>
            <strong>Custom terms</strong> (Annotation settings): your own list of words or names, one per line (e.g. a
            lab's gene panel). They are highlighted as <em>Custom term</em> (whole words, any letter case), get their own
            tab in the tables, and count in the statistics and networks. Tick <em>Custom term</em> among the entity types,
            and click <em>Re-annotate</em> after changing the list. Matches never overlap the tagger's own matches.
          </li>
        </ul>
      </Section>

      <ApiScripts />

      <Section id="help-privacy" title="Privacy and fair use">
        <ul>
          <li>
            Uploaded files and pasted text are processed on the OnTheFly server, stored only to convert and show them,
            and <strong>deleted after {retentionText}</strong>. Removing a document from the list deletes it straight
            away. The example files are part of OnTheFly and are not affected.
          </li>
          <li>
            To find entities, the text of your documents is sent to the JensenLab tagger (
            <ExtLink href={taggerUrl}>{taggerUrl.replace(/^https?:\/\//, '')}</ExtLink>). Identifiers of the recognised
            genes/proteins are sent to <ExtLink href="https://string-db.org">STRING</ExtLink> to look up their names.
          </li>
          <li>
            Only when you ask for them: the identifiers of linked terms are sent to STRING and to the JensenLab API (
            <em>Check known associations</em>), gene identifiers to g:Profiler (other identifiers and orthologs), networks
            to NORMA or Arena3D, and article ids to Europe PMC. <em>Annotated PDF</em> sends the highlight positions to
            the OnTheFly server, which writes them into the document's PDF.
          </li>
          <li>
            Only when you click the send button are the <strong>selected gene lists</strong> (named after your documents
            and sheets) sent to Flame 3.0 ({flameHost}).
          </li>
          <li>OnTheFly has no user accounts and does not use cookies or third-party trackers.</li>
          <li>
            Document PDFs are not stored in your browser's cache, and other web sites cannot make your browser add,
            annotate or delete documents here.
          </li>
          <li>
            To share the server fairly, each address may have at most 6 documents converting at the same time and send a
            limited number of requests per 10 minutes. If you reach a limit, OnTheFly says how long to wait; very large
            scans are read up to 200 pages.
          </li>
          <li>
            For confidential documents you can run your own copy of OnTheFly; the source code is on{' '}
            <ExtLink href="https://github.com/PavlopoulosLab/OnTheFly">GitHub</ExtLink>.
          </li>
        </ul>
      </Section>

      <Section id="help-cite" title="How to cite">
        <p>If OnTheFly helps your work, please cite:</p>
        <OnTheFlyCitations />
        <p>For the enrichment analysis, please also cite Flame:</p>
        <FlameCitations />
      </Section>
    </article>
  )
}
