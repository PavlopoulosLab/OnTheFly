// File formats, client-side upload validation and small formatting helpers.
import type { AppConfig, SourceFormat } from '../types'

export interface FormatGroup {
  label: string
  extensions: string[]
  /** How the server turns the file into a PDF for display. */
  conversion: string
  /** Optional converter the format depends on (see AppConfig.converters). */
  needs?: keyof AppConfig['converters']
}

/** Supported formats as documented in docs/ARCHITECTURE.md. The server's acceptedExtensions list is authoritative. */
export const FORMAT_GROUPS: FormatGroup[] = [
  {
    label: 'PDF',
    extensions: ['.pdf'],
    conversion:
      'Displayed as is. A scanned PDF without a text layer is passed through OCR (when available) so that its text can be annotated.',
  },
  {
    label: 'Office text documents',
    extensions: ['.doc', '.docx', '.odt', '.rtf'],
    conversion: 'Converted to PDF with LibreOffice, keeping fonts, tables and figures.',
    needs: 'libreoffice',
  },
  {
    label: 'Spreadsheets',
    extensions: ['.xls', '.xlsx', '.xlsm', '.ods'],
    conversion:
      'Read directly on the server (no LibreOffice needed). Every visible, non-empty sheet is laid out as a table and gets its own sheet tab; hidden and empty sheets are left out.',
  },
  {
    label: 'Flat text and tables',
    extensions: ['.txt', '.tsv', '.csv'],
    conversion: 'Typeset as a PDF; comma- and tab-separated files are laid out as a table.',
  },
  {
    label: 'XML',
    extensions: ['.xml'],
    conversion: 'Typeset as a PDF, showing the XML text.',
  },
  {
    label: 'Images',
    extensions: ['.bmp', '.png', '.jpg', '.jpeg', '.tif', '.tiff'],
    conversion:
      'Text is recognised with the built-in OCR (RapidOCR, PP-OCRv6), which reads the gene labels of pathway diagrams well; the image becomes a PDF with an invisible text layer. Recognition errors are possible.',
    needs: 'ocr',
  },
  {
    label: 'PostScript',
    extensions: ['.ps', '.eps'],
    conversion: 'Converted to PDF with Ghostscript; OCR is used if the result has no text.',
    needs: 'ghostscript',
  },
]

/** Short label of a document's source format (DocumentInfo.sourceFormat). */
export const SOURCE_FORMAT_LABEL: Record<SourceFormat, string> = {
  pdf: 'PDF',
  office: 'Office',
  text: 'Text',
  table: 'Table',
  xml: 'XML',
  image: 'Image (OCR)',
  postscript: 'PostScript',
}

export const CONVERTER_LABEL: Record<keyof AppConfig['converters'], string> = {
  libreoffice: 'LibreOffice',
  ocr: 'OCR (RapidOCR)',
  ghostscript: 'Ghostscript',
}

/** Lower-case extension including the dot ('' when the name has none). */
export function extensionOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i > 0 && i < name.length - 1 ? name.slice(i).toLowerCase() : ''
}

export interface FileLike {
  name: string
  size: number
}

export interface RejectedFile {
  name: string
  reason: string
}

/**
 * Checks files before they are uploaded: extension, size and the document limit.
 * `currentCount` is the number of documents already loaded or being uploaded.
 * Files beyond the limit are rejected individually, so the first ones still go through.
 */
export function validateFiles<T extends FileLike>(
  files: T[],
  config: Pick<AppConfig, 'maxFiles' | 'maxFileMB' | 'acceptedExtensions' | 'maxOfficeMB' | 'maxSpreadsheetMB'>,
  currentCount: number,
): { accepted: T[]; rejected: RejectedFile[] } {
  const accepted: T[] = []
  const rejected: RejectedFile[] = []
  const accepts = new Set(config.acceptedExtensions.map((e) => e.toLowerCase()))
  const maxBytes = config.maxFileMB * 1024 * 1024
  for (const file of files) {
    const ext = extensionOf(file.name)
    if (!accepts.has(ext)) {
      rejected.push({
        name: file.name,
        reason: ext ? `${ext} files are not supported.` : 'The file has no extension, so its format is unknown.',
      })
    } else if (file.size === 0) {
      rejected.push({ name: file.name, reason: 'The file is empty.' })
    } else if (OFFICE_TEXT.has(ext) && config.maxOfficeMB && file.size > config.maxOfficeMB * 1024 * 1024) {
      rejected.push({
        name: file.name,
        reason: `The document is ${formatBytes(file.size)}; Word and other office documents are limited to ${config.maxOfficeMB} MB. Save it as PDF (usually much smaller) or split it.`,
      })
    } else if (SPREADSHEET.has(ext) && config.maxSpreadsheetMB && file.size > config.maxSpreadsheetMB * 1024 * 1024) {
      rejected.push({
        name: file.name,
        reason: `The spreadsheet is ${formatBytes(file.size)}; spreadsheets are limited to ${config.maxSpreadsheetMB} MB. Save only the sheets you need, or save them as CSV.`,
      })
    } else if (file.size > maxBytes) {
      rejected.push({
        name: file.name,
        reason: `The file is ${formatBytes(file.size)}; the limit is ${config.maxFileMB} MB per file.`,
      })
    } else if (currentCount + accepted.length >= config.maxFiles) {
      rejected.push({
        name: file.name,
        reason: `At most ${config.maxFiles} documents can be loaded at a time. Remove a document to make room.`,
      })
    } else {
      accepted.push(file)
    }
  }
  return { accepted, rejected }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** UTF-8 size of a string in bytes (what the server receives for pasted text). */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Something went wrong. Please try again.'
}

const OFFICE_TEXT = new Set(['.doc', '.docx', '.odt', '.rtf'])
const SPREADSHEET = new Set(['.xls', '.xlsx', '.xlsm', '.ods'])
const ZIP_BASED = new Set(['.docx', '.xlsx', '.xlsm', '.odt', '.ods'])

const startsWith = (head: Uint8Array, ...sig: number[]) => sig.every((b, i) => head[i] === b)
const ascii = (head: Uint8Array, n = 1024) => String.fromCharCode(...head.subarray(0, n))
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const ZIP = [0x50, 0x4b, 0x03, 0x04]

function looksBinary(head: Uint8Array): boolean {
  if (startsWith(head, 0xff, 0xfe) || startsWith(head, 0xfe, 0xff) || startsWith(head, 0xef, 0xbb, 0xbf)) return false
  const sample = head.subarray(0, 4096)
  let even = 0
  let odd = 0
  for (let i = 0; i < sample.length; i++) if (sample[i] === 0) i % 2 ? odd++ : even++
  const half = sample.length / 2
  if (sample.length >= 8 && ((odd > 0.4 * half && even < 0.05 * half) || (even > 0.4 * half && odd < 0.05 * half))) return false // UTF-16
  if (even + odd > 0) return true
  return startsWith(head, 0x25, 0x50, 0x44, 0x46) || startsWith(head, ...ZIP) || startsWith(head, ...OLE) || startsWith(head, 0x89, 0x50, 0x4e, 0x47)
}

/** What the first bytes look like, for messages. */
function describe(head: Uint8Array): string | null {
  const text = ascii(head, 64).replace(/^\ufeff|^[\s\u00ef\u00bb\u00bf]+/, '').toLowerCase()
  if (startsWith(head, 0x25, 0x50, 0x44, 0x46)) return 'a PDF'
  if (startsWith(head, ...ZIP)) return 'a ZIP archive'
  if (startsWith(head, ...OLE)) return 'an old-format Office file (.doc/.xls)'
  if (startsWith(head, 0x89, 0x50, 0x4e, 0x47)) return 'a PNG image'
  if (startsWith(head, 0xff, 0xd8, 0xff)) return 'a JPEG image'
  if (text.startsWith('gif8')) return 'a GIF image'
  if (text.startsWith('{\\rtf')) return 'an RTF document'
  if (text.startsWith('<')) return 'a web page or XML'
  if (startsWith(head, 0x4d, 0x5a)) return 'a Windows program'
  if (!looksBinary(head)) return 'plain text'
  return null
}

/**
 * Whether the first bytes of a file match its extension (the server checks again, more thoroughly). Returns why
 * the file is refused, or null when it looks right.
 */
export function contentProblem(ext: string, head: Uint8Array): string | null {
  if (head.length === 0) return 'The file is empty.'
  const text = ascii(head).replace(/^[\s\u00ef\u00bb\u00bf]+/, '')
  let ok: boolean
  if (ext === '.pdf') ok = ascii(head).includes('%PDF-')
  else if (ZIP_BASED.has(ext)) {
    if (startsWith(head, ...OLE)) {
      return `This ${ext} file is protected by a password, or is an old-format Office file renamed to ${ext}. Remove the password (or save it again as ${ext}) and add it again.`
    }
    ok = startsWith(head, ...ZIP)
  } else if (ext === '.doc') ok = startsWith(head, ...OLE) || text.startsWith('{\\rtf')
  else if (ext === '.xls') {
    if (!startsWith(head, ...OLE) && text.toLowerCase().startsWith('<')) {
      return 'This .xls file is really a web page (HTML/XML saved with an Excel name). Open it in Excel or LibreOffice and save it as .xlsx or CSV.'
    }
    ok = startsWith(head, ...OLE)
  } else if (ext === '.rtf') ok = text.startsWith('{\\rtf')
  else if (ext === '.png') ok = startsWith(head, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
  else if (ext === '.jpg' || ext === '.jpeg') ok = startsWith(head, 0xff, 0xd8, 0xff)
  else if (ext === '.bmp') ok = startsWith(head, 0x42, 0x4d)
  else if (ext === '.tif' || ext === '.tiff') ok = startsWith(head, 0x49, 0x49, 0x2a, 0x00) || startsWith(head, 0x4d, 0x4d, 0x00, 0x2a)
  else if (ext === '.ps') ok = text.startsWith('%!') || startsWith(head, 0x04, 0x25, 0x21)
  else if (ext === '.eps') ok = text.startsWith('%!') || startsWith(head, 0xc5, 0xd0, 0xd3, 0xc6)
  else if (['.txt', '.csv', '.tsv', '.xml'].includes(ext)) ok = !looksBinary(head)
  else ok = true
  if (ok) return null
  const found = describe(head)
  return `The file's content does not look like a ${ext} file${found ? ` (it looks like ${found})` : ''}. Check that it is not damaged or renamed; it was not added.`
}

async function readHead(file: Blob, bytes = 8192): Promise<Uint8Array | null> {
  const part = file.slice(0, bytes)
  try {
    if (typeof part.arrayBuffer === 'function') return new Uint8Array(await part.arrayBuffer())
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
      reader.onerror = () => resolve(null)
      reader.readAsArrayBuffer(part)
    })
  } catch {
    return null
  }
}

/** Checks the content of files before they are uploaded; files that cannot be read are left to the server. */
export async function checkFileContents<T extends File>(files: T[]): Promise<{ accepted: T[]; rejected: RejectedFile[] }> {
  const accepted: T[] = []
  const rejected: RejectedFile[] = []
  for (const file of files) {
    const head = await readHead(file)
    const problem = head ? contentProblem(extensionOf(file.name), head) : null
    if (problem) rejected.push({ name: file.name, reason: problem })
    else accepted.push(file)
  }
  return { accepted, rejected }
}
