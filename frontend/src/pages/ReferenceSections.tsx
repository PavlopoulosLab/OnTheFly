// Help sections built from data: file formats (from the server configuration) and entity categories.
import { CATEGORIES } from '../categories'
import { CONVERTER_LABEL, FORMAT_GROUPS } from '../components/files'
import type { AppConfig } from '../types'
import { databasesOf, Section } from './helpParts'

export function FormatsSection({ config }: { config: AppConfig | null }) {
  const maxFiles = config?.maxFiles ?? 30
  const maxMB = config?.maxFileMB ?? 50
  const accepted = config ? new Set(config.acceptedExtensions) : null
  const known = new Set(FORMAT_GROUPS.flatMap((g) => g.extensions))
  const otherExtensions = config ? config.acceptedExtensions.filter((e) => !known.has(e)) : []

  return (
    <Section id="help-formats" title="Supported formats and limits">
      <p>
        You can load up to <strong>{maxFiles} documents</strong> at a time, each up to <strong>{maxMB} MB</strong>;
        Word and other office documents up to <strong>{config?.maxOfficeMB ?? 10} MB</strong> and spreadsheets up to{' '}
        <strong>{config?.maxSpreadsheetMB ?? 5} MB</strong> (they grow a lot when converted; save large ones as PDF or
        CSV). Every file is converted to PDF on the server, so it keeps its original look (fonts, columns, tables,
        figures); the text of that PDF is what gets annotated.
      </p>
      <ul>
        <li>
          <strong>Format check.</strong> Before anything is uploaded, your browser checks that each file's content
          matches its extension (a renamed, damaged or password-protected file, or a web page saved as .xls, is refused
          with a message saying what it looks like); the server checks again before converting it.
        </li>
        <li>
          <strong>Time limits.</strong> Converting a document stops after{' '}
          {Math.round((config?.convertTimeoutS ?? 120) / 60)} minutes and annotating it after{' '}
          {Math.round((config?.annotateTimeoutS ?? 120) / 60)} minutes, so a file that hangs never blocks the others;
          the document then shows a message and a Retry button. Progress bars show the upload, the conversion time and
          the annotation (part by part for long documents).
        </li>
      </ul>
      <div className="table-wrap">
        <table className="doc-table">
          <caption>File formats</caption>
          <thead>
            <tr>
              <th scope="col">Format</th>
              <th scope="col">Extensions</th>
              <th scope="col">How it is shown</th>
              {config && <th scope="col">On this server</th>}
            </tr>
          </thead>
          <tbody>
            {FORMAT_GROUPS.map((g) => {
              const exts = accepted ? g.extensions.filter((e) => accepted.has(e)) : g.extensions
              const available = !g.needs || !config || config.converters[g.needs]
              return (
                <tr key={g.label}>
                  <th scope="row">{g.label}</th>
                  <td>
                    <code>{(exts.length ? exts : g.extensions).join(' ')}</code>
                  </td>
                  <td>{g.conversion}</td>
                  {config && (
                    <td>
                      {exts.length === 0 ? (
                        <span className="tag tag-warn">Not accepted</span>
                      ) : available ? (
                        <span className="tag tag-ok">Available</span>
                      ) : (
                        <span className="tag tag-warn">Needs {CONVERTER_LABEL[g.needs!]}</span>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
            {otherExtensions.length > 0 && (
              <tr>
                <th scope="row">Other</th>
                <td>
                  <code>{otherExtensions.join(' ')}</code>
                </td>
                <td>Converted to PDF on the server.</td>
                <td>
                  <span className="tag tag-ok">Available</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <ul>
        <li>
          <strong>Pasted text</strong> becomes a document of its own (the same size limit applies). <em>Load example</em>{' '}
          fills in the example text of OnTheFly 2.0.
        </li>
        <li>
          <strong>OCR</strong> (optical character recognition) is used for images, and for scanned PDF and PostScript
          files that contain no text. Recognition errors are possible, so check important terms against the original.
        </li>
        <li>Long documents work, but conversion and annotation take longer.</li>
        <li>Password-protected or damaged files cannot be converted; the document list then shows the reason.</li>
      </ul>
    </Section>
  )
}

export function CategoriesSection() {
  return (
    <Section id="help-categories" title="Entity types, colours and databases">
      <div className="table-wrap">
        <table className="doc-table">
          <caption>Entity types recognised by the tagger</caption>
          <thead>
            <tr>
              <th scope="col">Colour</th>
              <th scope="col">Entity type</th>
              <th scope="col">Group</th>
              <th scope="col">Links to</th>
            </tr>
          </thead>
          <tbody>
            {CATEGORIES.map((c) => (
              <tr key={c.key}>
                <td>
                  <span className="swatch swatch-lg" style={{ background: c.color }} aria-hidden="true" />
                  <span className="visually-hidden">{c.color}</span>
                </td>
                <th scope="row">{c.label}</th>
                <td>{c.group}</td>
                <td>{databasesOf(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Genes and proteins are identified by the protein identifiers used by STRING (Ensembl for most organisms); their
        names and descriptions are looked up in STRING. Chemicals are PubChem compounds. Tissues, diseases, environments
        and phenotypes are ontology terms (BRENDA Tissue Ontology, Disease Ontology, ENVO and phenotype ontologies), shown
        in the EBI Ontology Lookup Service (OLS).
      </p>
    </Section>
  )
}
