import type { AppConfig } from '../types'
import { asset } from './Header'

export interface ExampleFile {
  /** File name under public/examples/. */
  file: string
  label: string
  description: string
  /** Converter the example needs; hidden when the server lacks it. */
  needs?: keyof AppConfig['converters']
  /** Organism to switch to when the example is loaded into an empty workspace. */
  taxid?: number
}

export const EXAMPLES: ExampleFile[] = [
  {
    file: 'gpcr-oligomerization-review.pdf',
    label: 'PDF article',
    description: 'Review on G protein–coupled receptor oligomerization (12 pages)',
  },
  {
    file: 'nf-kb-overview.docx',
    label: 'Word document',
    description: 'Short overview of the NF-κB family',
    needs: 'libreoffice',
  },
  {
    file: 'gene-table.csv',
    label: 'CSV table',
    description: 'Human genes with coordinates and Ensembl ids',
  },
  {
    file: 'drosophila-rel.txt',
    label: 'Fly text',
    description: 'Drosophila Relish (NF-κB) function; switches the organism to D. melanogaster',
    taxid: 7227,
  },
  {
    file: 'kinetochore-figure.png',
    label: 'Image (OCR)',
    description: 'Figure of kinetochore proteins, read with OCR',
    needs: 'ocr',
  },
]

export const exampleUrl = (ex: ExampleFile) => asset(`examples/${ex.file}`)

/** Downloads a bundled example and wraps it as a File, ready for the normal upload path. */
export async function fetchExample(ex: ExampleFile): Promise<File> {
  const res = await fetch(exampleUrl(ex))
  if (!res.ok) throw new Error(`The example "${ex.file}" could not be loaded (${res.status}).`)
  const blob = await res.blob()
  return new File([blob], ex.file, { type: blob.type })
}
