// Annotations in standard text-mining formats, for NLP pipelines and training data:
//   BioC XML and BioC JSON (one passage per page), PubTator (title + text, tab-separated annotations), and
//   BRAT standoff (.txt + .ann per document, with normalisations, zipped with annotation.conf).
// A document's text is its page texts joined by "\n"; offsets are character offsets into that text
// (JavaScript string indices: identical to Unicode characters except for rare symbols outside the BMP).
import { categoryOf } from '../categories'
import { crc32 } from '../export/imageExport'
import type { EntityRef, LoadedDocument, ProteinInfo } from '../types'

export type AnnotationFormat = 'bioc-xml' | 'bioc-json' | 'pubtator' | 'brat'

export interface FlatAnnotation {
  id: string
  start: number
  end: number
  text: string
  /** e.g. "Gene" or "Disease"; "Ambiguous" when the candidates are of different types. */
  type: string
  /** Normalised identifiers, e.g. ["STRING:9606.ENSP00000269305"]; several for an ambiguous match. */
  identifiers: string[]
  /** Gene names from STRING, when known. */
  names: string[]
}

export interface FlatDocument {
  id: string
  name: string
  text: string
  /** Offset of each page in `text`. */
  pageOffsets: number[]
  pages: string[]
  organism?: number
  annotations: FlatAnnotation[]
}

/** BioC/BRAT type names (no spaces). */
const TYPE_NAME: Record<string, string> = {
  protein: 'Gene',
  chemical: 'Chemical',
  organism: 'Species',
  go_bp: 'GO_biological_process',
  go_cc: 'GO_cellular_component',
  go_mf: 'GO_molecular_function',
  tissue: 'Tissue',
  disease: 'Disease',
  environment: 'Environment',
  apo: 'Phenotype',
  fypo: 'Phenotype',
  mpheno: 'Phenotype',
  nbo: 'Behaviour',
  mammalian_phenotype: 'Phenotype',
  custom: 'Custom_term',
}

/** A database-prefixed identifier, e.g. STRING:9606.ENSP…, PubChem:CID2244, NCBITaxon:9606, DOID:162. */
export function normalisedId(ref: EntityRef): string {
  if (ref.type > 0) return `STRING:${ref.type}.${ref.id}`
  if (ref.type === -1) {
    const cid = /^CID[ms]?0*(\d+)$/.exec(ref.id)?.[1]
    return cid ? `PubChem:CID${cid}` : `STITCH:${ref.id}`
  }
  if (ref.type === -2) return `NCBITaxon:${ref.id}`
  if (ref.type === -1000) return `custom:${ref.id}`
  return ref.id // GO:, BTO:, DOID:, ENVO:, APO:, FYPO:, MP:, NBO: are already prefixed
}

export function flattenDocument(doc: LoadedDocument, index: number, proteinInfo: Record<string, ProteinInfo>): FlatDocument | null {
  if (!doc.annotation || !doc.pageTexts) return null
  const pages = doc.pageTexts
  const pageOffsets: number[] = []
  let at = 0
  for (const p of pages) {
    pageOffsets.push(at)
    at += p.length + 1
  }
  const annotations: FlatAnnotation[] = []
  let n = 0
  doc.annotation.pages.forEach((page, pi) => {
    for (const m of page.matches) {
      const refs = doc.annotation!.entities[m.key] ?? []
      if (refs.length === 0) continue
      const keys = [...new Set(refs.map((r) => categoryOf(r)?.key ?? 'other'))]
      const type = keys.length === 1 ? TYPE_NAME[keys[0]] ?? 'Other' : 'Ambiguous'
      annotations.push({
        id: `T${++n}`,
        start: pageOffsets[pi] + m.start,
        end: pageOffsets[pi] + m.end,
        text: pages[pi].slice(m.start, m.end),
        type,
        identifiers: refs.map(normalisedId),
        names: refs.filter((r) => r.type > 0 && proteinInfo[r.id]?.name).map((r) => proteinInfo[r.id].name),
      })
    }
  })
  return {
    id: `doc${index + 1}`,
    name: doc.info.name,
    text: pages.join('\n'),
    pageOffsets,
    pages,
    organism: doc.taxid,
    annotations,
  }
}

const xmlEsc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const today = () => new Date().toISOString().slice(0, 10).replace(/-/g, '')

export function toBiocXml(docs: FlatDocument[]): string {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE collection SYSTEM "BioC.dtd">',
    '<collection>',
    '  <source>OnTheFly (JensenLab tagger)</source>',
    `  <date>${today()}</date>`,
    '  <key>onthefly.key</key>',
  ]
  for (const d of docs) {
    out.push('  <document>', `    <id>${xmlEsc(d.id)}</id>`, `    <infon key="name">${xmlEsc(d.name)}</infon>`)
    if (d.organism) out.push(`    <infon key="organism">NCBITaxon:${d.organism}</infon>`)
    d.pages.forEach((text, pi) => {
      const offset = d.pageOffsets[pi]
      const end = offset + text.length
      out.push('    <passage>', '      <infon key="type">page</infon>', `      <infon key="page">${pi + 1}</infon>`, `      <offset>${offset}</offset>`, `      <text>${xmlEsc(text)}</text>`)
      for (const a of d.annotations.filter((x) => x.start >= offset && x.end <= end)) {
        out.push(
          `      <annotation id="${a.id}">`,
          `        <infon key="type">${xmlEsc(a.type)}</infon>`,
          `        <infon key="identifier">${xmlEsc(a.identifiers.join(';'))}</infon>`,
          ...(a.names.length ? [`        <infon key="name">${xmlEsc(a.names.join(';'))}</infon>`] : []),
          `        <location offset="${a.start}" length="${a.end - a.start}"/>`,
          `        <text>${xmlEsc(a.text)}</text>`,
          '      </annotation>',
        )
      }
      out.push('    </passage>')
    })
    out.push('  </document>')
  }
  out.push('</collection>', '')
  return out.join('\n')
}

export function toBiocJson(docs: FlatDocument[]): string {
  return JSON.stringify(
    {
      source: 'OnTheFly (JensenLab tagger)',
      date: today(),
      key: 'onthefly.key',
      infons: {},
      documents: docs.map((d) => ({
        id: d.id,
        infons: { name: d.name, ...(d.organism ? { organism: `NCBITaxon:${d.organism}` } : {}) },
        passages: d.pages.map((text, pi) => {
          const offset = d.pageOffsets[pi]
          const end = offset + text.length
          return {
            offset,
            infons: { type: 'page', page: String(pi + 1) },
            text,
            sentences: [],
            annotations: d.annotations
              .filter((a) => a.start >= offset && a.end <= end)
              .map((a) => ({
                id: a.id,
                infons: { type: a.type, identifier: a.identifiers.join(';'), ...(a.names.length ? { name: a.names.join(';') } : {}) },
                text: a.text,
                locations: [{ offset: a.start, length: a.end - a.start }],
              })),
            relations: [],
          }
        }),
        relations: [],
      })),
    },
    null,
    1,
  )
}

/** PubTator: "id|t|title", "id|a|text" (line breaks as spaces, same length), then id, start, end, mention, type, identifier. */
export function toPubTator(docs: FlatDocument[]): string {
  const blocks = docs.map((d) => {
    const title = d.name.replace(/[\r\n|]/g, ' ')
    const shift = title.length + 1 // offsets count the title and one space
    const lines = [`${d.id}|t|${title}`, `${d.id}|a|${d.text.replace(/[\r\n]/g, ' ')}`]
    for (const a of d.annotations) {
      lines.push([d.id, a.start + shift, a.end + shift, a.text.replace(/[\r\n\t]/g, ' '), a.type, a.identifiers.join(';')].join('\t'))
    }
    return lines.join('\n')
  })
  return blocks.join('\n\n') + '\n'
}

/** BRAT .ann: text-bound annotations (fragments split at line breaks) and one normalisation per identifier. */
export function toBratAnn(d: FlatDocument): string {
  const lines: string[] = []
  let n = 0
  for (const a of d.annotations) {
    const frags: string[] = []
    let s = a.start
    for (const part of a.text.split('\n')) {
      frags.push(`${s} ${s + part.length}`)
      s += part.length + 1
    }
    lines.push(`${a.id}\t${a.type} ${frags.join(';')}\t${a.text.replace(/\n/g, ' ')}`)
    for (const id of a.identifiers) {
      const [db, ...rest] = id.split(':')
      lines.push(`N${++n}\tReference ${a.id} ${db}:${rest.join(':')}\t${a.names[0] ?? a.text.replace(/\n/g, ' ')}`)
    }
  }
  return lines.join('\n') + (lines.length ? '\n' : '')
}

export function bratConf(docs: FlatDocument[]): string {
  const types = [...new Set(docs.flatMap((d) => d.annotations.map((a) => a.type)))].sort()
  return `[entities]\n${types.join('\n')}\n\n[relations]\n\n[events]\n\n[attributes]\n`
}

// ------------------------------------------------------------------ minimal ZIP (stored, no compression)

export function zip(files: { name: string; data: string | Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder()
  const entries = files.map((f) => ({ name: enc.encode(f.name), data: typeof f.data === 'string' ? enc.encode(f.data) : f.data }))
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const e of entries) {
    const crc = crc32(e.data)
    const local = new Uint8Array(30 + e.name.length)
    const v = new DataView(local.buffer)
    v.setUint32(0, 0x04034b50, true)
    v.setUint16(4, 20, true)
    v.setUint16(6, 0x0800, true) // UTF-8 names
    v.setUint16(8, 0, true) // stored
    v.setUint32(14, crc, true)
    v.setUint32(18, e.data.length, true)
    v.setUint32(22, e.data.length, true)
    v.setUint16(26, e.name.length, true)
    local.set(e.name, 30)
    const cd = new Uint8Array(46 + e.name.length)
    const c = new DataView(cd.buffer)
    c.setUint32(0, 0x02014b50, true)
    c.setUint16(4, 20, true)
    c.setUint16(6, 20, true)
    c.setUint16(8, 0x0800, true)
    c.setUint32(16, crc, true)
    c.setUint32(20, e.data.length, true)
    c.setUint32(24, e.data.length, true)
    c.setUint16(28, e.name.length, true)
    c.setUint32(42, offset, true)
    cd.set(e.name, 46)
    chunks.push(local, e.data)
    central.push(cd)
    offset += local.length + e.data.length
  }
  const cdSize = central.reduce((n, x) => n + x.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  const all = [...chunks, ...central, end]
  const out = new Uint8Array(all.reduce((n, x) => n + x.length, 0))
  let o = 0
  for (const x of all) {
    out.set(x, o)
    o += x.length
  }
  return out
}

/** The file for a format: name, MIME type and contents. */
export function annotationFile(docs: FlatDocument[], format: AnnotationFormat, base: string): { name: string; type: string; data: string | Uint8Array } {
  if (format === 'bioc-xml') return { name: `${base}_bioc.xml`, type: 'application/xml', data: toBiocXml(docs) }
  if (format === 'bioc-json') return { name: `${base}_bioc.json`, type: 'application/json', data: toBiocJson(docs) }
  if (format === 'pubtator') return { name: `${base}.pubtator`, type: 'text/plain', data: toPubTator(docs) }
  const used = new Set<string>()
  const files: { name: string; data: string }[] = [{ name: 'annotation.conf', data: bratConf(docs) }]
  for (const d of docs) {
    let stem = d.name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_').slice(0, 80) || d.id
    while (used.has(stem)) stem += '_'
    used.add(stem)
    files.push({ name: `${stem}.txt`, data: d.text }, { name: `${stem}.ann`, data: toBratAnn(d) })
  }
  return { name: `${base}_brat.zip`, type: 'application/zip', data: zip(files) }
}
