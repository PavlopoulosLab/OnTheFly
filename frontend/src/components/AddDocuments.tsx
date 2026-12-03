// "Add documents" view of the Annotate page: one card per way of bringing in text (PDFs, office documents,
// spreadsheets, images for OCR, any file, pasted text, the literature, examples, a saved session). Files can also
// be dropped anywhere on the view. The left panel keeps the documents, the annotation settings and the outputs.
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import type { ArticlePreview } from '../api'
import { SESSION_EXTENSION } from '../session'
import type { AppConfig, ExampleFile } from '../types'
import ExamplesMenu from './ExamplesMenu'
import type { RejectedFile } from './files'
import { asset } from './Header'
import LiteratureInput from './LiteratureInput'
import PasteText from './PasteText'

interface AddDocumentsProps {
  config: AppConfig | null
  /** Documents loaded or being uploaded. */
  count: number
  /** Validates and starts uploading; resolves to the files that were refused. */
  onFiles: (files: File[]) => RejectedFile[] | Promise<RejectedFile[]>
  onAddText: (text: string, name?: string) => Promise<boolean>
  onAddArticles: (articles: ArticlePreview[]) => Promise<boolean>
  onOpenSession: (file: File) => void
  examples: ExampleFile[] | null
  examplesError: string | null
  onRetryExamples: () => void
  onExample: (file: string) => string | null
  loadingExamples: ReadonlySet<string>
  /** Files are being uploaded and converted right now. */
  busy: boolean
  /** Shown when documents are already open: back to them. */
  onClose?: () => void
}

type IconName = 'pdf' | 'office' | 'sheet' | 'image' | 'file' | 'text' | 'literature' | 'examples' | 'session'

/** Simple line icons (24×24, currentColor). */
function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    pdf: (
      <>
        <path d="M6 2h9l5 5v15H6z" />
        <path d="M15 2v5h5" />
        <path d="M8.5 17v-4h1.5a1.2 1.2 0 0 1 0 2.4H8.5M12.5 17v-4h1a2 2 0 0 1 0 4zM17 13h-1.8v4M15.2 15h1.5" />
      </>
    ),
    office: (
      <>
        <path d="M6 2h9l5 5v15H6z" />
        <path d="M15 2v5h5" />
        <path d="M9 11h8M9 14h8M9 17h5" />
      </>
    ),
    sheet: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 9h18M3 14h18M9 4v16M15 4v16" />
      </>
    ),
    image: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="9" cy="10" r="1.8" />
        <path d="m21 16-5-5-9 9" />
      </>
    ),
    file: (
      <>
        <path d="M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5" />
        <path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
      </>
    ),
    text: (
      <>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </>
    ),
    literature: (
      <>
        <path d="M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2z" />
        <path d="M20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2z" />
      </>
    ),
    examples: (
      <>
        <path d="m12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z" />
      </>
    ),
    session: (
      <>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M12 11v5m0 0-2-2m2 2 2-2" />
      </>
    ),
  }
  return (
    <svg className="add-card-icon" viewBox="0 0 24 24" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

function Card({
  icon,
  title,
  children,
  wide,
  tone,
}: {
  icon: IconName
  title: string
  children: ReactNode
  wide?: boolean
  tone?: 'teal' | 'blue' | 'amber' | 'violet' | 'rose' | 'slate'
}) {
  return (
    <section className={`add-card${wide ? ' is-wide' : ''} tone-${tone ?? 'teal'}`} aria-label={title}>
      <header className="add-card-head">
        <span className="add-card-badge">
          <Icon name={icon} />
        </span>
        <h3>{title}</h3>
      </header>
      <div className="add-card-body">{children}</div>
    </section>
  )
}

/** A card's file button: its own picker, limited to the card's formats. */
function PickFiles({ label, accept, onFiles, disabled }: { label: string; accept: string[]; onFiles: (f: File[]) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => input.current?.click()} disabled={disabled}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={accept.join(',')}
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []))
          e.target.value = '' // allow choosing the same file again
        }}
      />
    </>
  )
}

const Exts = ({ list }: { list: string[] }) => (
  <p className="add-card-exts">
    {list.map((e) => (
      <code key={e}>{e}</code>
    ))}
  </p>
)

export default function AddDocuments(props: AddDocumentsProps) {
  const { config, count, onFiles, busy, onClose } = props
  const [rejected, setRejected] = useState<RejectedFile[]>([])
  const [dragging, setDragging] = useState(false)
  const sessionInput = useRef<HTMLInputElement>(null)
  const disabled = !config
  const full = !!config && count >= config.maxFiles
  const accepted = new Set(config?.acceptedExtensions ?? [])
  const has = (exts: string[]) => exts.filter((e) => !config || accepted.has(e))
  const take = (files: File[]) => {
    if (files.length === 0) return
    void Promise.resolve(onFiles(files)).then(setRejected)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (!disabled && !full) take(Array.from(e.dataTransfer.files))
  }
  const officeMB = config?.maxOfficeMB ?? 10
  const sheetMB = config?.maxSpreadsheetMB ?? 5
  const maxMB = config?.maxFileMB ?? 50
  const libreoffice = !config || config.converters.libreoffice
  const ocr = !config || config.converters.ocr

  const pdf = has(['.pdf'])
  const office = has(['.doc', '.docx', '.odt', '.rtf'])
  const sheets = has(['.xls', '.xlsx', '.xlsm', '.ods', '.csv', '.tsv'])
  const images = has(['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp'])
  const all = config?.acceptedExtensions ?? []

  return (
    <div
      className={`add-documents upload${dragging ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = disabled || full ? 'none' : 'copy'
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <div className="add-hero">
        <div>
          <h2>Find genes, chemicals, diseases and more in your documents</h2>
          <p>
            Choose how to bring in your text, or <strong>drop files anywhere here</strong>. Every document opens in its own
            tab, keeps its layout and is annotated automatically
            {config ? ` (up to ${config.maxFiles} documents at a time)` : ''}.
          </p>
        </div>
        {onClose && (
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Back to the documents
          </button>
        )}
      </div>

      {busy && (
        <p className="notice notice-info" role="status">
          <span className="spinner" aria-hidden="true" /> Preparing your documents: their progress is shown in the
          Documents list on the left.
        </p>
      )}
      {full && (
        <p className="notice notice-info" role="status">
          The limit of {config?.maxFiles} documents is reached. Remove a document to add another.
        </p>
      )}
      {rejected.length > 0 && (
        <div className="notice notice-error" role="alert">
          <div className="notice-head">
            <strong>{rejected.length === 1 ? 'One file was not added' : `${rejected.length} files were not added`}</strong>
            <button type="button" className="btn-icon" onClick={() => setRejected([])} aria-label="Dismiss">
              ×
            </button>
          </div>
          <ul>
            {rejected.map((r, i) => (
              <li key={`${r.name}-${i}`}>
                <span className="filename">{r.name}</span>: {r.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="add-grid">
        <Card icon="text" title="Paste text" tone="slate">
          <PasteText config={config} count={count} onAdd={props.onAddText} />
        </Card>

        <Card icon="pdf" title="PDF articles" tone="rose">
          <p>Papers, reports and supplements. Scanned PDFs without text are read with OCR.</p>
          <Exts list={pdf} />
          <p className="add-card-limit">Up to {maxMB} MB each</p>
          <PickFiles label="Upload PDFs…" accept={pdf} onFiles={take} disabled={disabled || full} />
        </Card>

        <Card icon="office" title="Word and OpenOffice" tone="blue">
          <p>Text documents, converted to PDF with LibreOffice so they keep fonts, tables and figures.</p>
          <Exts list={office} />
          <p className="add-card-limit">Up to {officeMB} MB each; save larger ones as PDF</p>
          {!libreoffice && <p className="notice notice-warn">This server has no LibreOffice, so these files cannot be opened.</p>}
          <PickFiles label="Upload documents…" accept={office} onFiles={take} disabled={disabled || full || !libreoffice} />
        </Card>

        <Card icon="sheet" title="Spreadsheets and tables" tone="teal">
          <p>Excel and OpenOffice workbooks (one tab per sheet), and comma- or tab-separated tables.</p>
          <Exts list={sheets} />
          <p className="add-card-limit">Spreadsheets up to {sheetMB} MB; save large ones as CSV</p>
          <PickFiles label="Upload tables…" accept={sheets} onFiles={take} disabled={disabled || full} />
        </Card>

        <Card icon="image" title="Images (OCR)" tone="amber">
          <p>Pathway diagrams, figures and scans: the text is recognised with OCR (check it, errors are possible).</p>
          <Exts list={images} />
          <p className="add-card-limit">Up to {maxMB} MB each</p>
          {!ocr && <p className="notice notice-warn">This server has no OCR, so images cannot be read.</p>}
          <PickFiles label="Upload images…" accept={images} onFiles={take} disabled={disabled || full || !ocr} />
        </Card>

        <Card icon="literature" title="From the literature" tone="violet">
          <p className="lit-badges" aria-label="Sources">
            <span className="lit-badge lit-pubmed">PubMed</span>
            <span className="lit-badge lit-pmc">PMC</span>
            <span className="lit-badge lit-doi">DOI</span>
            <span className="lit-via">via Europe PMC</span>
          </p>
          <LiteratureInput config={config} count={count} onAdd={props.onAddArticles} />
        </Card>

        <Card icon="file" title="Any supported file" tone="teal">
          <p>Mix formats in one go: also XML, plain text and PostScript. Or drop the files on this page.</p>
          <Exts list={all.filter((e) => ['.txt', '.xml', '.ps', '.eps'].includes(e))} />
          <PickFiles label="Choose files…" accept={all} onFiles={take} disabled={disabled || full} />
        </Card>

        <Card icon="session" title="Open a saved session" tone="slate">
          <p>
            Reopen documents, annotations and settings saved with <em>Save session</em> ({SESSION_EXTENSION}), without
            annotating again.
          </p>
          <button type="button" className="btn btn-secondary" onClick={() => sessionInput.current?.click()}>
            Open session…
          </button>
          <input
            ref={sessionInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) props.onOpenSession(file)
            }}
          />
        </Card>

        <Card icon="examples" title="Examples" tone="amber" wide>
          <p>Thirteen ready-made files of every type: one click opens and annotates one.</p>
          <ExamplesMenu
            examples={props.examples}
            error={props.examplesError}
            onRetry={props.onRetryExamples}
            onOpen={props.onExample}
            loading={props.loadingExamples}
            disabled={disabled || full}
            defaultOpen={count === 0}
          />
        </Card>
      </div>

      <ol className="add-steps">
        <li>
          <strong>Add documents</strong> with the cards above.
        </li>
        <li>
          <strong>Set the organism and entity types</strong> under <em>Annotation settings</em> on the left.
        </li>
        <li>
          <strong>Read, review and analyse</strong>: highlights, entity tables, statistics and co-occurrence networks.
        </li>
        <li className="steps-flame">
          <img src={asset('flame-logo-small.png')} alt="" width={14} height={21} />
          <span>
            <strong>Send genes to Flame 3.0</strong> for enrichment.
          </span>
        </li>
      </ol>
    </div>
  )
}
