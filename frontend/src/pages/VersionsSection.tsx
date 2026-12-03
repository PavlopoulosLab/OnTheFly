// Help section comparing OnTheFly 1.0 (2009), 2.0 (2021) and 3.0. The 1.0 and 2.0 columns follow their
// publications and the 2.0 help pages (in this repository's git history).
import { Section } from './helpParts'

const NO = '—'

const ROWS: { feature: string; v1: string; v2: string; v3: string }[] = [
  {
    feature: 'Released',
    v1: '2009 (Bioinformatics)',
    v2: '2021 (NAR Genomics and Bioinformatics)',
    v3: '2026',
  },
  {
    feature: 'Technology',
    v1: 'Web application',
    v2: 'R/Shiny web server; Docker image',
    v3: 'Python (FastAPI) server and React web app in one Docker image; REST API',
  },
  {
    feature: 'Entity recognition',
    v1: 'Reflect tagging service',
    v2: 'EXTRACT / JensenLab tagger',
    v3: 'JensenLab tagger, plus your own custom terms',
  },
  {
    feature: 'Entity types',
    v1: 'Genes/proteins and chemicals',
    v2: 'Genes/proteins of the chosen organism, chemicals, organisms, GO terms, tissues, diseases, environments, phenotypes',
    v3: 'The same types, with an organism per document; custom terms',
  },
  {
    feature: 'Input',
    v1: 'Microsoft Office, PDF and plain-text documents',
    v2: 'PDF, Word, Excel, RTF, text, XML and images (OCR); up to 10 files',
    v3: 'Also OpenOffice/LibreOffice, CSV/TSV, PostScript, pasted text and articles by PubMed ID, PMC ID or DOI; new OCR; up to 30 files of 50 MB',
  },
  {
    feature: 'Document view',
    v1: 'HTML with highlighted entities and pop-ups',
    v2: 'HTML (pdf2htmlEX) with highlighted entities and pop-ups',
    v3: 'Original layout (pdf.js) with highlights, hover cards, keyboard navigation, zoom and full screen',
  },
  {
    feature: 'Entity tables',
    v1: 'Summary of the entities found',
    v2: 'One table, filtered by type; datasets of selected terms',
    v3: 'One tab per type; duplicates and ambiguous matches grouped; one selection for tables and document',
  },
  {
    feature: 'Statistics and document comparison',
    v1: NO,
    v2: NO,
    v3: 'Bar charts, word cloud, similarity heatmaps, UpSet plot of gene lists',
  },
  {
    feature: 'Networks',
    v1: 'Protein and chemical association networks (STITCH)',
    v2: 'Protein–protein (STRING) and protein–chemical (STITCH) networks',
    v3: 'Co-occurrence networks (sentence, paragraph, document) with significance (Fisher, FDR), typed relations and known vs new links (STRING, DISEASES, TISSUES); open in NORMA or Arena3Dweb',
  },
  {
    feature: 'Functional enrichment',
    v1: NO,
    v2: 'g:Profiler and aGOtool (ontologies, pathways, domains, diseases, literature)',
    v3: 'In Flame 3.0, one click away (eight enrichment tools, STRING networks and more)',
  },
  {
    feature: 'Downloads',
    v1: NO,
    v2: 'Entity tables (CSV); datasets (CSV, Excel, PDF)',
    v3: 'CSV; gene lists (Ensembl, Entrez, UniProt, HGNC, orthologs); BioC, PubTator, BRAT; annotated PDF; figures (PNG, JPEG, TIFF, SVG); HTML report; sessions',
  },
]

export default function VersionsSection() {
  return (
    <Section id="help-versions" title="OnTheFly 1.0, 2.0 and 3.0 compared">
      <div className="table-wrap">
        <table className="doc-table version-table">
          <caption className="visually-hidden">Features of OnTheFly 1.0, 2.0 and 3.0</caption>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">OnTheFly 1.0</th>
              <th scope="col">OnTheFly 2.0</th>
              <th scope="col" className="is-current">
                OnTheFly 3.0
              </th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.feature}>
                <th scope="row">{r.feature}</th>
                {[r.v1, r.v2].map((v, i) => (
                  <td key={i} className={v === NO ? 'is-none' : undefined}>
                    {v === NO ? <span aria-label="not available">{NO}</span> : v}
                  </td>
                ))}
                <td className="is-current">{r.v3}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        — not available. The 1.0 and 2.0 columns summarise their publications (see <em>How to cite</em>).
      </p>
    </Section>
  )
}
