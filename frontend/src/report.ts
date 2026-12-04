// A self-contained HTML report of the session: parameters used, per-document summary, entity types, most
// frequent terms, the full entity table (with links to the databases) and the gene list. It opens in any
// browser, offline, and prints to PDF (e.g. as supplementary material).
import { categoryOf } from './categories'
import { sourceLink } from './links'
import { reportText, runReport, type RunReport } from './params/runParams'
import { perGroup, summarise, topTerms } from './stats/stats'
import { geneRows } from './tables/geneExport'
import { groupEntities } from './tables/grouping'
import { buildRows, type EntityRow } from './tables/rows'
import type { AppConfig, LoadedDocument, Organism, ProteinInfo, RefKey } from './types'
import { displayVersion } from './version'

/** Rows of the entity table in the report (larger sessions are cut, with a note). */
export const REPORT_MAX_ROWS = 5000

export function esc(s: string | number): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function link(row: EntityRow, proteinInfo: Record<string, ProteinInfo>): string {
  if (row.group.ambiguous) return esc(row.identifier)
  const ref = row.group.candidates[0]
  const l = sourceLink(ref, proteinInfo[ref.id])
  return l ? `<a href="${esc(l.url)}">${esc(row.identifier)}</a>` : esc(row.identifier)
}

function paramsHtml(report: RunReport): string {
  const docs = report.documents
    .map(
      (d) => `<tr><th scope="row">${esc(d.name)}</th><td>${esc(d.organism)}</td><td>${esc(d.textSource)}</td><td>${esc(
        d.annotatedAtIso ? `${d.annotatedAt} (${d.duration})` : d.status,
      )}</td><td class="n">${d.matches}</td><td class="n">${d.entities}</td><td class="n">${d.ambiguous}</td></tr>`,
    )
    .join('')
  const common = report.common.map((p) => `<dt>${esc(p.label)}</dt><dd>${esc(p.value)}</dd>`).join('')
  const warnings = report.documents.flatMap((d) => d.warnings.map((w) => `<li><b>${esc(d.name)}:</b> ${esc(w)}</li>`))
  return `<table><thead><tr><th>Document / sheet</th><th>Organism</th><th>Text</th><th>Annotated</th><th class="n">Matches</th><th class="n">Entities</th><th class="n">Ambiguous</th></tr></thead><tbody>${docs}</tbody></table>
<dl>${common}</dl>${warnings.length ? `<h3>Warnings</h3><ul>${warnings.join('')}</ul>` : ''}`
}

export function buildReportHtml(
  docs: LoadedDocument[],
  organisms: Organism[],
  config: AppConfig | null,
  proteinInfo: Record<string, ProteinInfo>,
  selected: ReadonlySet<RefKey>,
  now = new Date(),
): string {
  const annotated = docs.filter((d) => d.annotation && d.pageTexts)
  const rows = buildRows(groupEntities(annotated, null, null), annotated, proteinInfo).sort(
    (a, b) => b.mentionCount - a.mentionCount || a.name.localeCompare(b.name),
  )
  const report = runReport(annotated, null, organisms, config, [])
  const sum = summarise(rows)
  const groups = perGroup(rows).filter((g) => g.entities > 0)
  const top = topTerms(rows, 'all', 30, 'mentions')
  const maxTop = Math.max(1, ...top.map((r) => r.mentionCount))
  const genes = geneRows(rows, selected, proteinInfo)
  const shownRows = rows.slice(0, REPORT_MAX_ROWS)
  const ocrDocs = annotated.filter((d) => d.info.sourceFormat === 'image' || d.info.warnings.some((w) => w.startsWith('OCR was used')))

  const tiles = [
    ['Documents', annotated.length],
    ['Distinct entities', sum.entities],
    ['Mentions', sum.mentions],
    ['Genes/proteins', sum.genes],
    ['Ambiguous', sum.ambiguous],
  ]
    .map(([l, v]) => `<div class="tile"><b>${esc(Number(v).toLocaleString('en'))}</b><span>${esc(l)}</span></div>`)
    .join('')

  const groupTable = groups
    .map((g) => `<tr><td><i style="background:${esc(g.color)}"></i>${esc(g.group)}</td><td class="n">${g.entities}</td><td class="n">${g.mentions}</td></tr>`)
    .join('')

  const topTable = top
    .map(
      (r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.categoryLabel)}</td><td class="bar"><span style="width:${((r.mentionCount / maxTop) * 100).toFixed(1)}%"></span></td><td class="n">${r.mentionCount}</td><td class="n">${r.docCounts.length}</td></tr>`,
    )
    .join('')

  const entityTable = shownRows
    .map((r) => {
      const c = categoryOf(r.group.candidates[0])
      return `<tr><td>${esc(r.name)}${r.group.ambiguous ? ' <em>(ambiguous)</em>' : ''}</td><td><i style="background:${esc(c?.color ?? '#ccc')}"></i>${esc(r.categoryLabel)}</td><td>${link(r, proteinInfo)}</td><td>${esc(r.group.surfaces.slice(0, 4).map((s) => s.text).join(', '))}</td><td class="n">${r.mentionCount}</td><td>${esc(r.docCounts.map((d) => `${d.name} (${d.count})`).join('; '))}</td></tr>`
    })
    .join('')

  const geneList = genes.rows.map((g) => esc(g.symbol)).join(', ')
  const title = `OnTheFly report · ${now.toLocaleDateString()}`

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--ink:#1c2430;--muted:#5f6b7a;--line:#d9dde3;--soft:#f5f7fa;--green:#087f70}
body{margin:0;font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:var(--ink);background:#fff}
main{max-width:1100px;margin:0 auto;padding:32px 24px 48px}
h1{margin:0;font-size:26px}h1 span{color:var(--green)}h2{margin:32px 0 8px;font-size:19px;border-bottom:2px solid var(--green);padding-bottom:4px}
h3{font-size:15px;margin:16px 0 6px}.sub{color:var(--muted);margin:4px 0 0}
table{width:100%;border-collapse:collapse;margin:8px 0;font-size:13px}th,td{padding:4px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
thead th{background:var(--soft);position:sticky;top:0}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 16px;font-size:13px}dt{color:var(--muted)}dd{margin:0}
i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:baseline}
.tiles{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:16px 0}.tile{border:1px solid var(--line);border-radius:8px;padding:8px 12px}
.tile b{display:block;font-size:22px;color:var(--green)}.tile span{color:var(--muted);font-size:12px}
td.bar{width:35%}td.bar span{display:block;height:12px;border-radius:3px;background:#2a78d6}
.genes{padding:10px 12px;background:var(--soft);border-radius:8px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;word-break:break-word}
.warn{padding:8px 12px;border:1px solid #e8c76a;background:#fff4d6;color:#8a5a00;border-radius:6px}
a{color:#1a5fb4}pre{white-space:pre-wrap;font-size:12px;background:var(--soft);padding:10px;border-radius:6px}
footer{margin-top:40px;color:var(--muted);font-size:12px}
@media print{main{padding:0}thead th{position:static}h2{break-after:avoid}tr{break-inside:avoid}}
</style></head>
<body><main>
<h1><span>OnTheFly</span> report</h1>
<p class="sub">${esc(now.toLocaleString())} · ${esc(config?.version ? `OnTheFly ${displayVersion(config.version)}` : 'OnTheFly')} · ${annotated.length} ${annotated.length === 1 ? 'document' : 'documents'}</p>
${ocrDocs.length ? `<p class="warn"><b>OCR:</b> the text of ${esc(ocrDocs.map((d) => d.info.name).join(', '))} comes from image recognition; some terms may be misread or missing.</p>` : ''}
<div class="tiles">${tiles}</div>

<h2>Parameters used</h2>
${paramsHtml(report)}

<h2>Entity types</h2>
<table><thead><tr><th>Type</th><th class="n">Distinct entities</th><th class="n">Mentions</th></tr></thead><tbody>${groupTable}</tbody></table>

<h2>Most frequent terms</h2>
<table><thead><tr><th>Term</th><th>Type</th><th>Mentions</th><th class="n">#</th><th class="n">Documents</th></tr></thead><tbody>${topTable}</tbody></table>

<h2>Genes/proteins (${genes.rows.length}${genes.onlySelected ? ', selected' : ''})</h2>
<p class="genes">${geneList || '—'}</p>

<h2>All entities (${rows.length.toLocaleString('en')})</h2>
${rows.length > REPORT_MAX_ROWS ? `<p class="sub">The ${REPORT_MAX_ROWS.toLocaleString('en')} most mentioned are listed; download the CSV in the Entities tab for all.</p>` : ''}
<table><thead><tr><th>Name</th><th>Type</th><th>Identifier</th><th>Matched text</th><th class="n">Mentions</th><th>Documents</th></tr></thead><tbody>${entityTable}</tbody></table>

<h2>Parameters as text</h2>
<pre>${esc(reportText('Parameters used', report))}</pre>

<footer>Made with OnTheFly (Pavlopoulos Lab, BSRC “Alexander Fleming”). Entities recognised by the JensenLab tagger; gene names from STRING. Please cite OnTheFly and the tagger when you use these results.</footer>
</main></body></html>
`
}

/** e.g. onthefly_report_2026-12-03.html */
export function reportFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `onthefly_report_${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.html`
}
