// Help: practical instructions per file type (what happens to the file and how to get good results).
// Limits are the server defaults (backend/onthefly/render.py, sheets.py, convert.py); keep them in sync.
import { exampleHref } from '../components/examples'
import type { AppConfig } from '../types'
import { Section } from './helpParts'

const fmt = (n: number) => n.toLocaleString('en')

function NeedsNote({ config, tool, label }: { config: AppConfig | null; tool: keyof AppConfig['converters']; label: string }) {
  if (!config) return null
  return config.converters[tool] ? (
    <span className="tag tag-ok">available on this server</span>
  ) : (
    <span className="tag tag-warn">needs {label}, not installed on this server</span>
  )
}

export default function FileTypesSection({ config }: { config: AppConfig | null }) {
  return (
    <Section id="help-filetypes" title="Working with Excel and other file types">
      <p>
        Every file is turned into pages that look like the original and the text on those pages is annotated. What
        that means in practice, and how to get the best results, depends on the type of file.
      </p>

      <h3 id="help-excel">Excel and other spreadsheets (.xlsx, .xls, .ods)</h3>
      <ul>
        <li>
          <strong>Every worksheet becomes its own sheet tab</strong> inside the file’s tab, in workbook order, with
          a heading “Sheet: <em>name</em>”. <em>All sheets</em> shows the whole workbook. Try{' '}
          <a href={exampleHref('excel_multi_sheet.xlsx')}>the Excel example with four sheets</a> or{' '}
          <a href={exampleHref('openoffice_single_sheet.ods')}>the LibreOffice example with one sheet</a>.
        </li>
        <li>
          <strong>Hidden and empty sheets are left out</strong>, as are chart sheets; the document list tells you which.
          Unhide a sheet in Excel and save the file if you want it included.
        </li>
        <li>
          Cells are shown as a table. <strong>Formulas show their last calculated value</strong>, as saved by Excel
          or LibreOffice; files written by scripts that never computed the formulas show those cells empty. Dates
          are shown as <code>YYYY-MM-DD</code>; charts, images and comments are not shown.
        </li>
        <li>
          <strong>Gene lists:</strong> OnTheFly recognises gene and protein <em>names</em> and their synonyms, in
          any letter case (<code>abca13</code>, <code>ABCA13</code>). Database identifiers in cells, such as Ensembl
          gene ids (<code>ENSG…</code>), are not recognised: keep a column with gene symbols, or paste a list of
          identifiers straight into Flame 3.0.
        </li>
        <li>
          <strong>Watch out for Excel’s date conversion:</strong> Excel silently turns some gene symbols into dates
          (<code>SEPT2</code> → 2-Sep, <code>MARCH1</code> → 1-Mar). Such cells then hold a date, not the gene. Format
          gene columns as <em>Text</em> before typing or importing them.
        </li>
        <li>
          Choose the <strong>organism</strong> in the annotation options before the workbook is annotated (or click{' '}
          <em>Re-annotate</em> after changing it): gene symbols are matched against that organism’s genes.
        </li>
        <li>
          In the <em>Entities</em> tab, <em>This sheet</em> limits the table to the sheet shown; with{' '}
          <em>All documents</em>, the <em>Documents</em> column names the sheet (“file › sheet”). When sending genes
          to Flame, <strong>every sheet can be its own list</strong>.
        </li>
        <li>
          Large workbooks are trimmed so they stay readable: at most {fmt(50)} sheets and {fmt(250_000)} cells per
          workbook, {fmt(60_000)} cells and {fmt(200)} columns per sheet (wide sheets are split into blocks of 14
          columns). Anything left out is reported. Split very large workbooks, or save the relevant sheet as CSV.
        </li>
        <li>Password-protected workbooks cannot be opened; macros are never run.</li>
      </ul>

      <h3 id="help-csv">Comma- and tab-delimited tables (.csv, .tsv)</h3>
      <ul>
        <li>
          Shown as a table, like a spreadsheet with one sheet; very wide tables are split into blocks of columns. The
          same advice about gene symbols applies.
        </li>
        <li>
          Save the file as UTF-8 if you can (Excel: <em>CSV UTF-8</em>); other encodings are detected, but accented
          letters and Greek symbols are safest in UTF-8.
        </li>
        <li>
          Use <code>.csv</code> for comma-separated and <code>.tsv</code> for tab-separated files. Try the{' '}
          <a href={exampleHref('example_comma_delimited.csv')}>CSV</a> and{' '}
          <a href={exampleHref('example_tab_delimited.tsv')}>TSV</a> examples.
        </li>
      </ul>

      <h3 id="help-pdf">PDF files (.pdf)</h3>
      <ul>
        <li>
          Shown exactly as they are. Most articles have a text layer, so annotation is immediate. Try{' '}
          <a href={exampleHref('pdf_file_1.pdf')}>Example PDF 1</a>.
        </li>
        <li>
          <strong>Scanned PDFs</strong> (pictures of pages) have no text: OnTheFly reads every page without text with
          its built-in OCR <NeedsNote config={config} tool="ocr" label="RapidOCR" /> and adds an invisible text layer;
          the page keeps its look. Rotated scans are read the way they are displayed.
        </li>
        <li>Password-protected PDFs cannot be opened; remove the password first. Up to {fmt(5_000)} pages.</li>
      </ul>

      <h3 id="help-word">Word, OpenOffice/LibreOffice and RTF documents (.doc, .docx, .odt, .rtf)</h3>
      <ul>
        <li>
          Converted to PDF with LibreOffice <NeedsNote config={config} tool="libreoffice" label="LibreOffice" />, so
          headings, tables and figures keep their place. Text inside figures (pictures) is not read.
        </li>
        <li>
          Tracked changes and comments appear as they would when printed; accept or remove them first if they should
          not be annotated.
        </li>
        <li>If a document does not convert, save it as PDF in Word or LibreOffice and upload the PDF instead.</li>
      </ul>

      <h3 id="help-text">Plain text and XML (.txt, .xml) and pasted text</h3>
      <ul>
        <li>
          Text is laid out on pages as it is, keeping line breaks; a form feed starts a new page. Pasted text is
          handled the same way. Up to {fmt(3_000_000)} characters and {fmt(2_000)} pages.
        </li>
        <li>
          XML is shown indented, tags included, so that its structure stays readable; very large XML files are shown
          as plain text.
        </li>
      </ul>

      <h3 id="help-images">Images (.bmp, .png, .jpg, .tif)</h3>
      <ul>
        <li>
          Text in images is read with the built-in OCR <NeedsNote config={config} tool="ocr" label="RapidOCR" /> (PaddleOCR's
          PP-OCRv6 models), word by word, so the highlights sit on the words of the image. It reads{' '}
          <strong>pathway diagrams</strong> well: all gene labels of the WikiPathways examples (try{' '}
          <a href={exampleHref('wp707_dna_damage_response.png')}>the DNA damage response pathway</a>), and keeps Greek
          letters such as NF-κB.
        </li>
        <li>
          Scans of printed text work best at 300 dpi; handwriting, tiny text and text over pictures are read poorly.
          OCR can make mistakes: check the highlights, and prefer the original PDF or Word file when you have it. Such
          documents always carry a warning (above the document, in the Entities and Statistics views, in every hover
          card and as an <em>OCR</em> tag on the Gene Lists for Flame page), because their text is image recognition, not text
          in the file.
        </li>
      </ul>

      <h3 id="help-ps">PostScript (.ps, .eps)</h3>
      <ul>
        <li>
          Converted with Ghostscript <NeedsNote config={config} tool="ghostscript" label="Ghostscript" />; if the
          file contains only drawings, OCR is used to find its text.
        </li>
      </ul>

      <h3 id="help-install">Enabling Word/RTF and PostScript: installing the converters</h3>
      <p>
        <strong>OCR is built in</strong>: it is part of the OnTheFly server, and its models (about 30 MB) are
        downloaded once. Word/OpenOffice/RTF documents and PostScript need two free programs on the{' '}
        <strong>server</strong> that runs OnTheFly: LibreOffice and Ghostscript. You do not install anything to use a
        public OnTheFly server; this is for whoever runs one, including a copy on your own computer.
        {config && (
          <>
            {' '}
            On this server: OCR <NeedsNote config={config} tool="ocr" label="RapidOCR" />, LibreOffice{' '}
            <NeedsNote config={config} tool="libreoffice" label="LibreOffice" />, Ghostscript{' '}
            <NeedsNote config={config} tool="ghostscript" label="Ghostscript" />.
          </>
        )}
      </p>
      <ul>
        <li>
          <strong>Docker</strong>: nothing to install. The OnTheFly Docker image already contains both programs and the
          OCR models, so <code>docker compose up</code> gives a server that handles every format.
        </li>
        <li>
          <strong>macOS</strong> (with <a href="https://brew.sh/" target="_blank" rel="noopener noreferrer">Homebrew</a>):
          <pre className="doc-code">
            <code>{`brew install --cask libreoffice  # Word, OpenOffice and RTF documents
brew install ghostscript         # PostScript`}</code>
          </pre>
        </li>
        <li>
          <strong>Debian / Ubuntu</strong> (also Windows with WSL):
          <pre className="doc-code">
            <code>{`sudo apt-get update
sudo apt-get install libreoffice-writer ghostscript libgl1 libglib2.0-0`}</code>
          </pre>
        </li>
        <li>
          <strong>Fedora / RHEL / Rocky</strong>:
          <pre className="doc-code">
            <code>sudo dnf install libreoffice-writer ghostscript mesa-libGL</code>
          </pre>
        </li>
        <li>
          <strong>Windows</strong>: use Docker Desktop with the OnTheFly image, or WSL with the Ubuntu commands above.
        </li>
        <li>
          Then <strong>restart the OnTheFly server</strong>: it looks for the programs when it starts. This page and the
          upload area then show the formats as available. Programs installed in unusual places can be set with the{' '}
          <code>SOFFICE_BIN</code> and <code>GS_BIN</code> environment variables. (<code>libgl1</code>/<code>mesa-libGL</code>
          and <code>libglib2.0-0</code> are libraries the OCR needs on Linux.)
        </li>
      </ul>

      <p className="notice notice-info">
        <strong>A format that does not work?</strong> Export or print the file to PDF and upload the PDF: it is the
        format OnTheFly shows most faithfully.
      </p>
    </Section>
  )
}
