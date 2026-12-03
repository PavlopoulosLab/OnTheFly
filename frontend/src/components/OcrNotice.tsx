// Warnings for documents whose text comes from OCR (images, scans): their "text" is image recognition, not
// the document's own text, so words — and therefore entity matches — can be misread or missed.
import type { DocumentInfo, LoadedDocument } from '../types'

/** 'full': all text is OCR (an image); 'partial': pages without text were OCR'd (scanned PDF, PostScript, Office). */
export type OcrKind = 'full' | 'partial'

export function ocrKind(info: DocumentInfo): OcrKind | null {
  if (info.sourceFormat === 'image') return 'full'
  return info.warnings.some((w) => w.startsWith('OCR was used')) ? 'partial' : null
}

const WHY =
  'Recognition can misread characters (l/1/I, O/0, rn/m, Greek letters) or miss small and rotated labels, so some matches may be wrong and some genes may be missing. Check important terms against the image.'

/** Always-visible warning above an OCR document in the Document view. */
export function OcrBanner({ doc }: { doc: LoadedDocument }) {
  const kind = ocrKind(doc.info)
  if (!kind) return null
  return (
    <div className="ocr-banner" role="note">
      <span className="ocr-banner-icon" aria-hidden="true">
        !
      </span>
      <p>
        <strong>{kind === 'full' ? 'Text read by OCR from an image.' : 'Some pages were read by OCR.'}</strong>{' '}
        {kind === 'full'
          ? 'The highlighted words come from image recognition, not from text in the file.'
          : 'Pages without a text layer (scans) were recognised from the page image, not from text in the file.'}{' '}
        {WHY}
      </p>
    </div>
  )
}

/** Note in the Entities and Statistics views when documents in scope were read by OCR. */
export function OcrScopeNote({ docs }: { docs: LoadedDocument[] }) {
  const ocr = docs.filter((d) => d.annotation && ocrKind(d.info))
  if (ocr.length === 0) return null
  const names = ocr.map((d) => d.info.name)
  const shown = names.slice(0, 4).join(', ') + (names.length > 4 ? ` and ${names.length - 4} more` : '')
  return (
    <div className="ocr-banner ocr-banner-compact" role="note">
      <span className="ocr-banner-icon" aria-hidden="true">
        !
      </span>
      <p>
        <strong>OCR:</strong> {ocr.length === 1 ? 'the entities of' : 'the entities of these documents:'} {shown}{' '}
        come from image recognition (OCR), not from text in the file; some may be
        misread or missing.
      </p>
    </div>
  )
}

/** One line for the hover card of a match in an OCR document. */
export function ocrPopupNote(kind: OcrKind | null): string | null {
  if (kind === 'full') return 'Read by OCR from the image: check the spelling against the picture.'
  if (kind === 'partial') return 'This document was partly read by OCR: on scanned pages, check the spelling against the image.'
  return null
}
