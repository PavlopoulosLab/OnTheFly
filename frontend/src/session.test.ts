import { describe, expect, it } from 'vitest'
import { base64ToBytes, buildSession, parseSession, sessionFileName, SESSION_EXTENSION } from './session'
import { makeDoc, TP53 } from './tables/testDocs'

describe('sessions', () => {
  it('round-trips documents, annotations, settings, selection and the PDF', async () => {
    const doc = { ...makeDoc('d', ['TP53'], { TP53: 'p' }, { p: [TP53] }), organism: 9606 }
    const pdf = new Blob([new Uint8Array([37, 80, 68, 70])]) // "%PDF"
    const { text, missingPdfs } = await buildSession(
      [doc],
      { taxid: 9606, categories: ['protein'] },
      new Set(['9606:ENSP00000269305']),
      { [TP53.id]: { id: TP53.id, name: 'TP53', annotation: 'p53' }, unused: { id: 'unused', name: 'X', annotation: '' } },
      '3.0.0',
      async () => pdf,
    )
    expect(missingPdfs).toEqual([])
    const s = parseSession(text)
    expect(s.app).toBe('OnTheFly 3.0.0')
    expect(s.documents[0]).toMatchObject({ name: 'd.pdf', organism: 9606, taxid: 9606, pageTexts: ['TP53'] })
    expect(s.documents[0].annotation!.entities.p).toEqual([TP53])
    expect([...base64ToBytes(s.documents[0].pdf!)]).toEqual([37, 80, 68, 70])
    expect(s.selected).toEqual(['9606:ENSP00000269305'])
    expect(Object.keys(s.proteinInfo)).toEqual([TP53.id]) // only the names the session needs
  })

  it('reports documents whose PDF is gone', async () => {
    const doc = makeDoc('d', ['x'], {}, {})
    const { text, missingPdfs } = await buildSession([doc], { taxid: 9606, categories: [] }, new Set(), {}, '', async () => null)
    expect(missingPdfs).toEqual(['d.pdf'])
    expect(parseSession(text).documents[0].pdf).toBeUndefined()
  })

  it('refuses files that are not sessions, with a clear message', () => {
    expect(() => parseSession('not json')).toThrow('not valid JSON')
    expect(() => parseSession('{"format":"other"}')).toThrow('not an OnTheFly session')
    expect(() => parseSession('{"format":"onthefly-session","version":99,"documents":[],"settings":{"categories":[]}}')).toThrow(
      'newer version',
    )
    expect(() =>
      parseSession(
        JSON.stringify({
          format: 'onthefly-session',
          version: 1,
          settings: { taxid: 9606, categories: [] },
          documents: [{ name: 'a', pageTexts: ['x', 'y'], annotation: { pages: [{ matches: [] }], entities: {}, warnings: [] } }],
        }),
      ),
    ).toThrow('does not match its pages')
  })

  it('names the file with the date and time', () => {
    expect(sessionFileName(new Date(2026, 11, 3, 9, 5))).toBe(`onthefly_session_2026-12-03_0905${SESSION_EXTENSION}`)
  })
})
