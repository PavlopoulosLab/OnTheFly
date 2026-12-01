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
  config: Pick<AppConfig, 'maxFiles' | 'maxFileMB' | 'acceptedExtensions'>,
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
