// Home page: what OnTheFly does, at a glance, with one-click ways in (an example, or your own documents).
import { CATEGORIES } from '../categories'
import { exampleHref, unavailableReason } from '../components/examples'
import { asset, DEFAULT_FLAME_URL } from '../components/Header'
import { hrefOf } from '../components/route'
import type { AppConfig, ExampleFile, Organism } from '../types'
import './home.css'

interface HomeProps {
  config: AppConfig | null
  organisms: Organism[]
  examples: ExampleFile[] | null
}

const COLOR = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.color])) as Record<string, string>

/** Example cards: file, title, what it shows. Shown when the server has the example. */
const SHOWCASE: { file: string; kind: string; title: string; text: string; icon: IconName }[] = [
  {
    file: 'pdf_file_1.pdf',
    kind: 'PDF article',
    title: 'A Nature Communications paper',
    text: 'Eleven pages, over a thousand highlighted genes, chemicals, tissues and GO terms, in the journal’s own layout.',
    icon: 'pdf',
  },
  {
    file: 'excel_multi_sheet.xlsx',
    kind: 'Excel workbook',
    title: 'Four sheets of expression data',
    text: 'Every worksheet gets its own tab; compare the sheets with similarity heatmaps.',
    icon: 'sheet',
  },
  {
    file: 'wp707_dna_damage_response.png',
    kind: 'Pathway image',
    title: 'DNA damage response (WP707)',
    text: 'Built-in OCR reads the gene labels of a WikiPathways diagram and makes them clickable.',
    icon: 'image',
  },
  {
    file: 'msword_example.docx',
    kind: 'Word document',
    title: 'An MS Word manuscript',
    text: 'Converted on the server, shown as it would print, annotated automatically.',
    icon: 'doc',
  },
]

type IconName = 'pdf' | 'sheet' | 'image' | 'doc' | 'layout' | 'link' | 'table' | 'chart' | 'scan' | 'flame' | 'lock' | 'code' | 'org'

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    pdf: 'M6 2h9l5 5v15H6zM15 2v5h5M9 13h6M9 17h6',
    doc: 'M6 2h9l5 5v15H6zM15 2v5h5M9 12h8M9 15h8M9 18h5',
    sheet: 'M4 4h16v16H4zM4 10h16M4 15h16M10 4v16',
    image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01',
    layout: 'M4 3h16v18H4zM8 7h8M8 11h8M8 15h5',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    table: 'M3 5h18v14H3zM3 10h18M9 5v14',
    chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    scan: 'M3 8V3h5M21 8V3h-5M3 16v5h5M21 16v5h-5M7 12h10',
    flame: 'M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-4 5-4 7-1-1-2-2-2-4-2 2-3 5-3 9 0 4 3 7 7 7z',
    lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
    code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16',
    org: 'M12 3c-4 3-4 15 0 18M12 3c4 3 4 15 0 18M4 9h16M4 15h16M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
  }
  return (
    <svg className="hm-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}

/** A highlighted term in the hero illustration. */
function Hl({ k, children }: { k: string; children: string }) {
  return (
    <mark className="hv-hl" style={{ ['--hl' as string]: COLOR[k] }}>
      {children}
    </mark>
  )
}

/** Hero illustration: an annotated page, its hover card, the entity table and the hand-off to Flame. */
function HeroVisual() {
  return (
    <div className="hv" aria-hidden="true">
      <div className="hv-glow" />
      <div className="hv-doc">
        <div className="hv-doc-bar">
          <span className="hv-dot" />
          <span className="hv-dot" />
          <span className="hv-dot" />
          <span className="hv-doc-name">paper.pdf · page 3</span>
        </div>
        <p className="hv-doc-title">Results</p>
        <p className="hv-doc-text">
          We measured <Hl k="protein">TP53</Hl> and <Hl k="protein">BRCA1</Hl> in <Hl k="tissue">ovarian</Hl> tumour
          samples treated with <Hl k="chemical">cisplatin</Hl> or <Hl k="chemical">aspirin</Hl>, and scored{' '}
          <Hl k="go_bp">DNA repair</Hl> and <Hl k="protein">PTGS2</Hl> levels in <Hl k="organism">mice</Hl> with{' '}
          <Hl k="disease">ovarian cancer</Hl>.
        </p>
        <div className="hv-lines">
          <span style={{ width: '92%' }} />
          <span style={{ width: '86%' }} />
          <span style={{ width: '64%' }} />
        </div>
      </div>

      <div className="hv-card">
        <div className="hv-card-head">
          <strong>TP53</strong>
          <span className="hv-chip" style={{ ['--hl' as string]: COLOR.protein }}>
            Gene / protein
          </span>
        </div>
        <div className="hv-card-sub">Cellular tumor antigen p53 · ENSP00000269305</div>
        <div className="hv-card-links">
          <span>STRING</span>
          <span>Ensembl</span>
          <span>UniProt</span>
          <span>GeneCards</span>
        </div>
      </div>

      <div className="hv-table">
        <div className="hv-table-head">
          <span>Entity</span>
          <span>Mentions</span>
        </div>
        {[
          ['TP53', 'protein', 12],
          ['cisplatin', 'chemical', 7],
          ['BRCA1', 'protein', 5],
          ['ovarian cancer', 'disease', 4],
        ].map(([name, k, n]) => (
          <div key={name as string} className="hv-row">
            <span>
              <i style={{ background: COLOR[k as string] }} />
              {name}
            </span>
            <b>{n}</b>
          </div>
        ))}
      </div>

      <div className="hv-flame">
        <img src={asset('flame-logo-small.png')} alt="" width={14} height={21} />
        <span>
          <strong>35 genes</strong> sent to Flame 3.0
        </span>
      </div>
    </div>
  )
}

export default function Home({ config, organisms, examples }: HomeProps) {
  const flameUrl = config?.flameUrl || DEFAULT_FLAME_URL
  const byFile = new Map((examples ?? []).map((e) => [e.file, e]))
  const showcase = SHOWCASE.filter((s) => {
    const ex = byFile.get(s.file)
    return ex && !unavailableReason(ex)
  })
  const firstExample = showcase[0]?.file ?? 'pdf_file_1.pdf'
  const retention = config?.retentionHours ?? 24

  const stats = [
    { value: String(CATEGORIES.length), label: 'entity types, from genes to phenotypes' },
    { value: config ? String(config.acceptedExtensions.length) : '20+', label: 'file formats, scans and images included' },
    { value: organisms.length ? organisms.length.toLocaleString() : '—', label: 'organisms for genes and proteins' },
    { value: examples ? String(examples.length) : '13', label: 'one-click examples' },
    { value: `${config?.maxFiles ?? 30} × ${config?.maxFileMB ?? 50} MB`, label: 'documents at once' },
  ]

  return (
    <article className="home">
      <section className="hm-hero">
        <div className="hm-hero-text">
          <p className="hm-kicker">
            <span className="hm-kicker-name">OnTheFly 3.0</span>
            <span className="hm-badge">free · no account · open source</span>
          </p>
          <h1>
            Read the paper.
            <br />
            <span className="hm-gradient">Get the biology.</span>
          </h1>
          <p className="hm-lead">
            Drop in PDFs, Word files, spreadsheets, scans or pathway pictures. OnTheFly finds the genes, proteins,
            chemicals, diseases and {CATEGORIES.length - 4} more entity types on every page, keeps the original layout,
            links every term to its database, and hands your genes to Flame 3.0 for enrichment.
          </p>
          <div className="hm-cta">
            <a className="hm-btn hm-btn-primary" href={exampleHref(firstExample)}>
              Try an example
              <span aria-hidden="true">→</span>
            </a>
            <a className="hm-btn hm-btn-ghost" href={hrefOf('annotate')}>
              Annotate your documents
            </a>
          </div>
          <p className="hm-powered">
            <span>Powered by</span>
            <span className="hm-pill">JensenLab tagger</span>
            <span className="hm-pill">STRING</span>
            <span className="hm-pill">PP-OCRv6</span>
            <span className="hm-pill">pdf.js</span>
            <span className="hm-pill">Flame 3.0</span>
          </p>
        </div>
        <HeroVisual />
      </section>

      <section className="hm-stats" aria-label="OnTheFly in numbers">
        {stats.map((s) => (
          <div key={s.label} className="hm-stat">
            <strong>{s.value}</strong>
            <span>{s.label}</span>
          </div>
        ))}
      </section>

      <section className="hm-section" aria-labelledby="hm-features">
        <h2 id="hm-features">From a pile of files to a gene list you can trust</h2>
        <p className="hm-section-lead">Everything happens in the browser tab: no installation, no scripts, no copy-and-paste.</p>
        <div className="hm-features">
          <Feature icon="layout" title="Your layout, untouched">
            Every format becomes a PDF shown with pdf.js: columns, tables and figures look exactly as in the original.
          </Feature>
          <Feature icon="link" title="Highlights that link out">
            Hover a term for its name, identifier and links to STRING, Ensembl, UniProt, PubChem, QuickGO and more.
          </Feature>
          <Feature icon="table" title="Tables that think">
            Synonyms merged into one row, ambiguous matches flagged, sortable like Flame, one tab per entity type.
          </Feature>
          <Feature icon="chart" title="Statistics and networks">
            Term frequencies, word clouds, document-similarity heatmaps and co-occurrence networks with the sentences
            behind every link.
          </Feature>
          <Feature icon="scan" title="Scans and pictures too">
            Built-in OCR reads scanned PDFs and pathway diagrams, so gene labels in images become searchable.
          </Feature>
          <Feature icon="flame" title="One click to enrichment">
            Send the genes of a document, or of many at once, to Flame 3.0 for pathways, networks and drugs.
          </Feature>
        </div>
      </section>

      <section className="hm-section hm-steps-section" aria-labelledby="hm-steps">
        <h2 id="hm-steps">Three steps, a few seconds</h2>
        <ol className="hm-steps">
          <li>
            <span className="hm-step-n">1</span>
            <h3>Add documents</h3>
            <p>Upload up to {config?.maxFiles ?? 30} files, paste text or pick an example, and choose the organism.</p>
          </li>
          <li>
            <span className="hm-step-n">2</span>
            <h3>Read and review</h3>
            <p>Highlights in the document, entities in sortable tables, charts in the Statistics tab.</p>
          </li>
          <li>
            <span className="hm-step-n">3</span>
            <h3>Enrich in Flame</h3>
            <p>Select the genes and send them, as one list or one list per document, to Flame 3.0.</p>
          </li>
        </ol>
      </section>

      {showcase.length > 0 && (
        <section className="hm-section" aria-labelledby="hm-examples">
          <h2 id="hm-examples">Start from an example</h2>
          <p className="hm-section-lead">One click opens a real document, annotated, in its own tab.</p>
          <div className="hm-examples">
            {showcase.map((s) => (
              <a key={s.file} className="hm-example" href={exampleHref(s.file)}>
                <span className="hm-example-icon">
                  <Icon name={s.icon} />
                </span>
                <span className="hm-example-kind">{s.kind}</span>
                <strong>{s.title}</strong>
                <span className="hm-example-text">{s.text}</span>
                <span className="hm-example-open">
                  Open <span aria-hidden="true">→</span>
                </span>
              </a>
            ))}
          </div>
          <p className="hm-more">
            <a href={hrefOf('help')}>All {examples?.length ?? 13} examples, file types and limits →</a>
          </p>
        </section>
      )}

      <section className="hm-flame" aria-labelledby="hm-flame">
        <img src={asset('flame-logo.png')} alt="Flame 3.0 logo" className="hm-flame-logo" />
        <div>
          <h2 id="hm-flame">Functional enrichment by Flame 3.0</h2>
          <p>
            OnTheFly finds the genes; Flame analyses them: eight enrichment tools side by side, STRING networks,
            regulators, drug signatures and publication-ready figures. Your lists arrive in a new Flame workspace,
            ready to explore.
          </p>
        </div>
        <div className="hm-flame-cta">
          <a className="hm-btn hm-btn-flame" href={flameUrl} target="_blank" rel="noopener noreferrer">
            Visit Flame 3.0
          </a>
          <a className="hm-flame-link" href={hrefOf('flame')}>
            Combine gene lists →
          </a>
        </div>
      </section>

      <section className="hm-trust" aria-label="Privacy and openness">
        <div>
          <Icon name="lock" />
          <span>
            <strong>Private by default.</strong> No account, no cookies; documents are deleted after {retention} hours.
          </span>
        </div>
        <div>
          <Icon name="code" />
          <span>
            <strong>Open source.</strong>{' '}
            <a href="https://github.com/PavlopoulosLab/OnTheFly" target="_blank" rel="noopener noreferrer">
              Code on GitHub
            </a>
            ; run your own copy with one Docker command.
          </span>
        </div>
        <div>
          <Icon name="org" />
          <span>
            <strong>Made by researchers.</strong>{' '}
            <a href="https://www.pavlopouloslab.info/" target="_blank" rel="noopener noreferrer">
              Pavlopoulos Lab
            </a>
            , BSRC “Alexander Fleming”. <a href={hrefOf('about')}>How to cite →</a>
          </span>
        </div>
      </section>

      <section className="hm-final">
        <h2>Ready when you are.</h2>
        <div className="hm-cta">
          <a className="hm-btn hm-btn-primary" href={hrefOf('annotate')}>
            Start annotating <span aria-hidden="true">→</span>
          </a>
          <a className="hm-btn hm-btn-ghost" href={hrefOf('help')}>
            Read the help
          </a>
        </div>
      </section>
    </article>
  )
}

function Feature({ icon, title, children }: { icon: IconName; title: string; children: string }) {
  return (
    <div className="hm-feature">
      <span className="hm-feature-icon">
        <Icon name={icon} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  )
}
