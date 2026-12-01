// Bundled example files: grouping with the labels shown to users, availability, and deep links
// (#/annotate?example=<file>, several as example=a,b or example=a&example=b).
import type { AppConfig, ExampleFile } from '../types'

export type ExampleGroup = ExampleFile['group']

/** Group order and headings, as worded for users. */
export const EXAMPLE_GROUPS: { group: ExampleGroup; title: string }[] = [
  { group: 'PDF', title: 'Example PDF Files' },
  { group: 'Office text', title: 'Example Office Text (MS Word, OpenOffice, LibreOffice etc) Files' },
  { group: 'Spreadsheet', title: 'Example spreadsheet (MS Excel, LibreOffice etc) files' },
  { group: 'Text', title: 'Example text files' },
  { group: 'Image', title: 'Example image files' },
]

/**
 * The examples bundled with OnTheFly (examples/ in the repository). The server's GET /api/examples is
 * authoritative (sizes, availability); this list is only used by the Help page while that list is not
 * loaded, so that the page always lists every example.
 */
export const BUNDLED_EXAMPLES: { file: string; label: string; group: ExampleGroup; needs: ExampleFile['needs'] }[] = [
  { file: 'pdf_file_1.pdf', label: 'Example PDF 1', group: 'PDF', needs: null },
  { file: 'pdf_file_2.pdf', label: 'Example PDF 2', group: 'PDF', needs: null },
  { file: 'msword_example.docx', label: 'MS Word (*.docx) example', group: 'Office text', needs: 'libreoffice' },
  { file: 'openoffice_example.odt', label: 'OpenOffice/LibreOffice (*.odt) example', group: 'Office text', needs: 'libreoffice' },
  { file: 'rtf_example.rtf', label: 'Rich Text Format (*.rtf) example', group: 'Office text', needs: 'libreoffice' },
  { file: 'openoffice_single_sheet.ods', label: 'LibreOffice (*.ods) example (1 sheet)', group: 'Spreadsheet', needs: null },
  { file: 'excel_multi_sheet.xlsx', label: 'MS Excel (*.xlsx) example (multiple sheets)', group: 'Spreadsheet', needs: null },
  { file: 'example_txt.txt', label: 'Simple text file (*.txt)', group: 'Text', needs: null },
  { file: 'example_tab_delimited.tsv', label: 'Tab delimited text file (*.tsv)', group: 'Text', needs: null },
  { file: 'example_comma_delimited.csv', label: 'Comma delimited text file (*.csv)', group: 'Text', needs: null },
  { file: 'wp707_dna_damage_response.png', label: 'Example image 1: DNA damage response pathway (WikiPathways WP707)', group: 'Image', needs: 'ocr' },
  { file: 'wp179_cell_cycle.jpg', label: 'Example image 2: Cell cycle pathway (WikiPathways WP179)', group: 'Image', needs: 'ocr' },
  { file: 'wp45_g1_to_s_cell_cycle_control.png', label: 'Example image 3: G1 to S cell cycle control (WikiPathways WP45)', group: 'Image', needs: 'ocr' },
]

/** ExampleFile entries for the bundled list, availability judged from the server configuration (if known). */
export function fallbackExamples(config: AppConfig | null): ExampleFile[] {
  return BUNDLED_EXAMPLES.map((e) => ({
    ...e,
    sizeBytes: 0,
    available: !e.needs || !config || config.converters[e.needs],
    downloadUrl: `/api/examples/${encodeURIComponent(e.file)}`,
  }))
}

/** Examples grouped in EXAMPLE_GROUPS order (server order kept inside a group); empty groups are left out. */
export function groupExamples(examples: ExampleFile[]): { group: ExampleGroup; title: string; items: ExampleFile[] }[] {
  const known = new Set(EXAMPLE_GROUPS.map((g) => g.group))
  const groups = EXAMPLE_GROUPS.map((g) => ({ ...g, items: examples.filter((e) => e.group === g.group) }))
  // A group the UI does not know yet is still shown, under its own name.
  for (const e of examples) {
    if (known.has(e.group)) continue
    let g = groups.find((x) => x.group === e.group)
    if (!g) groups.push((g = { group: e.group, title: `Example ${e.group} files`, items: [] }))
    g.items.push(e)
  }
  return groups.filter((g) => g.items.length > 0)
}

const NEEDS_LABEL: Record<NonNullable<ExampleFile['needs']>, string> = {
  libreoffice: 'LibreOffice',
  ocr: 'OCR (RapidOCR)',
  ghostscript: 'Ghostscript',
}

/** Why an example cannot be opened on this server, e.g. "needs LibreOffice on the server"; null when it can. */
export function unavailableReason(example: Pick<ExampleFile, 'available' | 'needs'>): string | null {
  if (example.available) return null
  return example.needs ? `needs ${NEEDS_LABEL[example.needs]} on the server` : 'not available on this server'
}

/** In-app link that opens the app with these examples loaded. */
export function exampleHref(...files: string[]): string {
  return `#/annotate?example=${files.map(encodeURIComponent).join(',')}`
}

function hashQuery(hash: string): URLSearchParams | null {
  const i = hash.indexOf('?')
  return i < 0 ? null : new URLSearchParams(hash.slice(i + 1))
}

/**
 * Example file names requested by a hash such as "#/annotate?example=a.pdf,b.xlsx" (also
 * "example=a.pdf&example=b.xlsx"), in order, without duplicates or empty names.
 */
export function parseExampleParam(hash: string): string[] {
  const params = hashQuery(hash)
  if (!params) return []
  const files = params
    .getAll('example')
    .flatMap((v) => v.split(','))
    .map((f) => f.trim())
    .filter(Boolean)
  return [...new Set(files)]
}

/** The hash without its example parameter (other parameters are kept); unchanged when it has none. */
export function stripExampleParam(hash: string): string {
  const params = hashQuery(hash)
  if (!params || !params.has('example')) return hash
  params.delete('example')
  const base = hash.slice(0, hash.indexOf('?'))
  const rest = params.toString()
  return rest ? `${base}?${rest}` : base
}

/**
 * Checks requested example names against the server's list: unknown names and examples that need a
 * converter the server lacks are refused with a reason. When the list is not known (null), all are accepted.
 */
export function checkExamples(
  files: string[],
  examples: ExampleFile[] | null,
): { accepted: string[]; rejected: { name: string; reason: string }[] } {
  const accepted: string[] = []
  const rejected: { name: string; reason: string }[] = []
  for (const file of files) {
    const ex = examples?.find((e) => e.file === file)
    if (examples && !ex) rejected.push({ name: file, reason: 'There is no example file with this name.' })
    else if (ex && !ex.available) rejected.push({ name: ex.label, reason: `This example ${unavailableReason(ex)}.` })
    else accepted.push(file)
  }
  return { accepted, rejected }
}
