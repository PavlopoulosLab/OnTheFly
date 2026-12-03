import { describe, expect, it } from 'vitest'
import { annotationFile, flattenDocument, normalisedId, toBiocJson, toBiocXml, toBratAnn, toPubTator, zip } from './annotationExport'
import { ASPIRIN, makeDoc, MT_CO2, PTGS2, TP53 } from './testDocs'

const doc = makeDoc('d', ['TP53 and aspirin.', 'COX-2 <here> & TP53'], { TP53: 'p', aspirin: 'c', 'COX-2': 'amb' }, {
  p: [TP53],
  c: [ASPIRIN],
  amb: [PTGS2, MT_CO2],
})
const flat = flattenDocument(doc, 0, { [TP53.id]: { id: TP53.id, name: 'TP53', annotation: '' } })!

describe('text-mining export formats', () => {
  it('flattens pages into one text with document offsets that point at the mentions', () => {
    expect(flat.text).toBe('TP53 and aspirin.\nCOX-2 <here> & TP53')
    for (const a of flat.annotations) expect(flat.text.slice(a.start, a.end)).toBe(a.text)
    const amb = flat.annotations.find((a) => a.text === 'COX-2')!
    expect(amb.identifiers).toEqual(['STRING:9606.ENSP00000356438', 'STRING:9606.ENSP00000354876'])
    expect(normalisedId(ASPIRIN)).toBe('PubChem:CID2244')
  })

  it('writes BioC XML (escaped) and BioC JSON with passages per page', () => {
    const xml = toBiocXml([flat])
    expect(xml).toContain('<passage>')
    expect(xml).toContain('COX-2 &lt;here&gt; &amp; TP53')
    expect(xml).toContain('<infon key="identifier">PubChem:CID2244</infon>')
    const json = JSON.parse(toBiocJson([flat]))
    expect(json.documents[0].passages).toHaveLength(2)
    expect(json.documents[0].passages[1].offset).toBe(18)
    expect(json.documents[0].passages[1].annotations.map((a: { text: string }) => a.text)).toEqual(['COX-2', 'TP53'])
  })

  it('writes PubTator with offsets that count the title', () => {
    const lines = toPubTator([flat]).trim().split('\n')
    const title = lines[0].split('|t|')[1]
    const text = lines[1].split('|a|')[1]
    const all = `${title} ${text}`
    for (const l of lines.slice(2)) {
      const [, s, e, mention] = l.split('\t')
      expect(all.slice(Number(s), Number(e))).toBe(mention)
    }
  })

  it('writes BRAT standoff with normalisations and a valid zip', () => {
    const ann = toBratAnn(flat)
    expect(ann).toMatch(/^T1\tGene 0 4\tTP53$/m)
    expect(ann).toMatch(/^N\d+\tReference T1 STRING:9606\.ENSP00000269305\tTP53$/m)
    const f = annotationFile([flat], 'brat', 'x')
    const bytes = f.data as Uint8Array
    expect(f.name).toBe('x_brat.zip')
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04])
    expect([...bytes.subarray(bytes.length - 22, bytes.length - 18)]).toEqual([0x50, 0x4b, 0x05, 0x06])
    expect(new DataView(bytes.buffer, bytes.byteOffset).getUint16(bytes.length - 12, true)).toBe(3) // conf, txt, ann
  })

  it('builds a zip whose stored data can be read back', () => {
    const z = zip([{ name: 'a.txt', data: 'hello' }])
    const v = new DataView(z.buffer)
    const nameLen = v.getUint16(26, true)
    expect(new TextDecoder().decode(z.subarray(30 + nameLen, 30 + nameLen + 5))).toBe('hello')
  })
})
