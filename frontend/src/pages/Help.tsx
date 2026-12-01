// User guide. Limits and available converters come from the server configuration when it is loaded.
import { DEFAULT_FLAME_URL } from '../components/Header'
import { hrefOf, scrollToId } from '../components/route'
import type { AppConfig, Organism } from '../types'
import FlameSection from './FlameSection'
import { ExtLink, FlameCitations, OnTheFlyCitations, Section } from './helpParts'
import { CategoriesSection, FormatsSection } from './ReferenceSections'

interface HelpProps {
  config: AppConfig | null
  organisms: Organism[]
}

const SECTIONS = [
  { id: 'help-overview', title: 'What OnTheFly does' },
  { id: 'help-flame', title: 'Functional enrichment with Flame 3.0' },
  { id: 'help-formats', title: 'Supported formats and limits' },
  { id: 'help-steps', title: 'Step by step' },
  { id: 'help-viewer', title: 'Reading an annotated document' },
  { id: 'help-categories', title: 'Entity types, colours and databases' },
  { id: 'help-tables', title: 'Entity tables: duplicates and ambiguous matches' },
  { id: 'help-send', title: 'Sending genes to Flame' },
  { id: 'help-privacy', title: 'Privacy' },
  { id: 'help-cite', title: 'How to cite' },
]

export default function Help({ config, organisms }: HelpProps) {
  const flameUrl = config?.flameUrl || DEFAULT_FLAME_URL
  const flameHost = flameUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')
  const taggerUrl = config?.taggerUrl || 'https://tagger.jensenlab.org'
  const notInFlame = organisms.filter((o) => !o.inFlame).length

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
          <li>Upload articles and other files (PDF, Word, Excel, OpenOffice, RTF, text, tables, XML, images, PostScript) or paste text.</li>
          <li>Read each document in its original layout with the recognised entities highlighted; hover over a highlight to see what it is and to open it in databases.</li>
          <li>Review the entities in sortable tables, in which repeated mentions and ambiguous matches are grouped.</li>
          <li>Select genes/proteins and send them with one click to Flame 3.0 for enrichment and further analysis.</li>
        </ul>
        <p className="notice notice-info">
          OnTheFly 3.0 concentrates on text mining. The functional enrichment, literature enrichment and interaction
          networks of OnTheFly 2.0 have moved to <strong>Flame 3.0</strong>, which does all of this and much more.
        </p>
      </Section>

      <FlameSection flameUrl={flameUrl} />

      <FormatsSection config={config} />

      <Section id="help-steps" title="Step by step">
        <ol className="steps-list">
          <li>
            <strong>Choose the organism and the entity types</strong> under <em>Annotation options</em>. The organism
            (default: human) decides which genes/proteins are recognised; type a species, common name or NCBI taxonomy id
            to find it{organisms.length > 0 && <> ({organisms.length} organisms are listed)</>}. Organisms that Flame 3.0
            does not support are marked <span className="tag tag-warn">not in Flame</span>
            {notInFlame > 0 && <> ({notInFlame} at present)</>}. All entity types are selected by default.
          </li>
          <li>
            <strong>Add documents</strong>: drag files onto the upload area or click <em>Choose files…</em>, paste text
            and click <em>Add text</em>, or click one of the <em>Try an example</em> buttons. The document list shows the
            progress of each file; if the server cannot convert a file, it shows why.
          </li>
          <li>
            <strong>Annotation is automatic</strong>: as soon as a document is displayed, its text is sent to the tagger.
            The document list shows the status (<em>Annotating…</em>, the number of matches, or an error with a{' '}
            <em>Retry</em> button).
          </li>
          <li>
            <strong>Read the document</strong>: switch between documents with the tabs above the viewer. Highlights are
            coloured by entity type; hover over one for details and database links.
          </li>
          <li>
            <strong>Review the entities</strong> in the table on the right, for the current document or for all
            documents. Sort by any column, search, filter by entity type, and click the number of mentions to jump to a
            mention in the document. <em>Download CSV</em> saves the table.
          </li>
          <li>
            <strong>Select genes/proteins</strong> with the check boxes, with <em>Select all</em> /{' '}
            <em>Select none</em>, or in the hover cards, and <strong>send them to Flame 3.0</strong>.
          </li>
          <li>
            <strong>Changed the options?</strong> After changing the organism or the entity types, click{' '}
            <em>Re-annotate</em> to annotate all documents again with the new settings.
          </li>
        </ol>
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
            contains. Click an item to hide or show those highlights; <em>Show all</em> brings them all back.
          </li>
          <li>When a text matches more than one entity (for example a gene and a disease of the same name), its card lists every candidate.</li>
        </ul>
      </Section>

      <CategoriesSection />

      <Section id="help-tables" title="Entity tables: duplicates and ambiguous matches">
        <ul>
          <li>
            <strong>Duplicates are grouped.</strong> A term mentioned many times, or written in different ways that point
            to the same entity (“p53” and “TP53”), is one row. The row shows each written form with its count (for
            example “p53 ×3, TP53 ×1”), the total number of mentions and, for all documents together, the documents in
            which it appears.
          </li>
          <li>
            <strong>Ambiguous matches are grouped and flagged.</strong> When a text matches several entities (for example
            “COX-2”, which can stand for more than one protein), its mentions form one row marked as ambiguous. Expand the
            row to see each candidate with its own identifier and links, and select the right one(s) individually.
          </li>
          <li>
            <strong>Selecting.</strong> Tick the check box of a row, or use <em>Select all</em> / <em>Select none</em>,
            which act on the rows currently shown (after search and filters). Candidates of ambiguous rows are{' '}
            <strong>not</strong> selected by <em>Select all</em> unless you tick{' '}
            <em>Include ambiguous candidates in Select all</em>. The selection is shared by the table, the hover cards
            and all documents.
          </li>
          <li>
            <strong>Scope.</strong> With several documents, choose <em>This document</em> or <em>All documents</em> above
            the table. Clicking a mention count opens the right document and scrolls to the mention.
          </li>
        </ul>
      </Section>

      <Section id="help-send" title="Sending genes to Flame">
        <ol>
          <li>Select the genes/proteins you are interested in. Only genes/proteins are sent; the other entity types are there for reading and reviewing.</li>
          <li>
            In the <em>Functional enrichment with Flame 3.0</em> panel below the entity table, choose one list per
            document (each named after its document) or one merged list.
          </li>
          <li>
            Click the send button. OnTheFly creates a new Flame workspace with your list(s) and opens it in a new tab;
            Flame recognises the identifiers itself. Run the enrichment there with any of Flame’s tools.
          </li>
        </ol>
        <p>
          Flame analyses one organism at a time. If your documents were annotated with different organisms, choose whose
          genes to send. Organisms marked <span className="tag tag-warn">not in Flame</span> can be annotated, but their
          genes cannot be sent.
        </p>
      </Section>

      <Section id="help-privacy" title="Privacy">
        <ul>
          <li>
            Uploaded files and pasted text are processed on the OnTheFly server, stored only to convert and show them,
            and <strong>deleted after 24 hours</strong>. Removing a document from the list deletes it straight away.
          </li>
          <li>
            To find entities, the text of your documents is sent to the JensenLab tagger (
            <ExtLink href={taggerUrl}>{taggerUrl.replace(/^https?:\/\//, '')}</ExtLink>). Identifiers of the recognised
            genes/proteins are sent to <ExtLink href="https://string-db.org">STRING</ExtLink> to look up their names.
          </li>
          <li>
            Only when you click the send button are the <strong>selected gene lists</strong> (named after your documents)
            sent to Flame 3.0 ({flameHost}).
          </li>
          <li>OnTheFly has no user accounts and does not use cookies or third-party trackers.</li>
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
