import { describe, expect, it } from 'vitest'
import { buildReportHtml, esc, reportFileName } from './report'
import { ASPIRIN, makeDoc, TP53 } from './tables/testDocs'

describe('HTML report', () => {
  it('contains the parameters, summary, top terms, entity links and gene list, escaped', () => {
    const doc = { ...makeDoc('d', ['TP53 and aspirin'], { TP53: 'p', aspirin: 'c' }, { p: [TP53], c: [ASPIRIN] }, { name: '<script>x</script>.pdf' }), organism: 9606 }
    const html = buildReportHtml([doc], [{ taxid: 9606, species: 'Homo sapiens', common: 'Human', inFlame: true }], null, {
      [TP53.id]: { id: TP53.id, name: 'TP53', annotation: 'p53' },
    }, new Set(), new Date(2026, 11, 3))
    expect(html).toContain('<title>OnTheFly report')
    expect(html).toContain('Homo sapiens (Human) (NCBI taxonomy 9606)')
    expect(html).toContain('https://www.ensembl.org') // identifier links to its database
    expect(html).toContain('<p class="genes">TP53</p>')
    expect(html).not.toContain('<script>x</script>')
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;.pdf')
  })

  it('escapes HTML and names the file by date', () => {
    expect(esc(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;')
    expect(reportFileName(new Date(2026, 11, 3))).toBe('onthefly_report_2026-12-03.html')
  })
})
