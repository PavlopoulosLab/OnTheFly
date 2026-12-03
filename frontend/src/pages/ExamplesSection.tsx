// Help section listing every bundled example file, with download and open-in-app links.
import { apiPath } from '../api'
import { exampleHref, fallbackExamples, groupExamples, unavailableReason } from '../components/examples'
import { formatBytes } from '../components/files'
import type { AppConfig, ExampleFile } from '../types'
import { Section } from './helpParts'

interface ExamplesSectionProps {
  /** Examples from the server; null while not loaded (the bundled list is shown instead). */
  examples: ExampleFile[] | null
  config: AppConfig | null
}

export default function ExamplesSection({ examples, config }: ExamplesSectionProps) {
  const list = examples ?? fallbackExamples(config)
  const groups = groupExamples(list)

  return (
    <Section id="help-examples" title="Example files">
      <p>
        OnTheFly comes with {list.length} example files in the formats it reads. <strong>Open in OnTheFly</strong> loads
        an example straight into the app, in its own tab, and annotates it like any upload (several examples can be
        open at the same time). <strong>Download</strong> saves the original file, for example to see what it looks like
        or to try uploading it yourself. In the app, the same examples are in the <em>Examples</em> menu under the upload
        area.
      </p>
      {groups.map((g) => {
        const openable = g.items.filter((ex) => ex.available)
        return (
          <div key={g.group} className="example-group">
            <h3>{g.title}</h3>
            <div className="table-wrap">
              <table className="doc-table example-table">
                <thead>
                  <tr>
                    <th scope="col">Example</th>
                    <th scope="col">File</th>
                    <th scope="col">Links</th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((ex) => {
                    const reason = unavailableReason(ex)
                    return (
                      <tr key={ex.file}>
                        <th scope="row">{ex.label}</th>
                        <td>
                          <code>{ex.file}</code>
                          {ex.sizeBytes > 0 && <span className="muted"> · {formatBytes(ex.sizeBytes)}</span>}
                        </td>
                        <td className="example-links">
                          <a href={apiPath(ex.downloadUrl)} download={ex.file}>
                            Download<span className="visually-hidden"> {ex.label}</span>
                          </a>
                          {reason ? (
                            <span className="tag tag-warn" title={`This example ${reason}.`}>
                              Open in OnTheFly: {reason}
                            </span>
                          ) : (
                            <a href={exampleHref(ex.file)}>
                              Open in OnTheFly<span className="visually-hidden">: {ex.label}</span>
                            </a>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {openable.length > 1 && (
              <p className="example-open-all">
                <a href={exampleHref(...openable.map((ex) => ex.file))}>
                  Open all {openable.length} {g.group === 'PDF' ? 'PDF' : g.group.toLowerCase()} examples
                </a>{' '}
                (each in its own tab)
              </p>
            )}
          </div>
        )
      })}
      <p className="hint">
        Links of the form <code>#/annotate?example=&lt;file&gt;</code> open examples directly, for instance in teaching
        material; several files are separated by commas (<code>?example=pdf_file_1.pdf,excel_multi_sheet.xlsx</code>).
      </p>
    </Section>
  )
}
