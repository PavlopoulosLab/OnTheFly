// Help section: using the OnTheFly REST API from scripts (Python, R, curl), for batch work on many files.
import { useState } from 'react'
import { Section } from './helpParts'

type Lang = 'python' | 'r' | 'curl'

/** The server the page was loaded from, including a sub-path deployment (e.g. https://host/onthefly). */
function serverUrl(): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  return `${window.location.origin}${base}`
}

function python(url: string) {
  return `# pip install requests pypdf
import pathlib, requests
from pypdf import PdfReader

BASE = "${url}"
TAXID = 9606                      # human; any NCBI taxonomy id from GET /api/organisms
CATEGORIES = ["protein", "chemical", "disease", "tissue"]

def page_texts(pdf_path):
    """One string per page (OnTheFly annotates page texts)."""
    return [page.extract_text() or "" for page in PdfReader(pdf_path).pages]

def genes_of(pages):
    ann = requests.post(f"{BASE}/api/annotate", json={
        "taxid": TAXID, "categories": CATEGORIES, "pages": pages}, timeout=300).json()
    # A match with a single candidate is unambiguous; a positive type is a gene/protein of TAXID.
    return sorted({refs[0]["id"] for refs in ann["entities"].values()
                   if len(refs) == 1 and refs[0]["type"] > 0})

lists = []
for pdf in sorted(pathlib.Path("papers").glob("*.pdf")):   # every PDF in ./papers
    genes = genes_of(page_texts(pdf))
    names = requests.post(f"{BASE}/api/resolve",
                          json={"taxid": TAXID, "ids": genes[:2000]}).json()["proteins"]
    print(pdf.name, len(genes), "genes:", ", ".join(names[g]["name"] for g in genes if g in names)[:200])
    lists.append({"name": pdf.stem, "genes": genes})

# One Flame workspace with one list per paper (at most 10 lists per request)
flame = requests.post(f"{BASE}/api/flame", json={"organism": TAXID, "lists": lists[:10]}).json()
print("Flame workspace:", flame["url"])
`
}

function r(url: string) {
  return `# install.packages(c("httr2", "pdftools"))
library(httr2)
library(pdftools)

base <- "${url}"
taxid <- 9606                     # human; any NCBI taxonomy id from GET /api/organisms
categories <- list("protein", "chemical", "disease", "tissue")

genes_of <- function(pages) {
  ann <- request(paste0(base, "/api/annotate")) |>
    req_body_json(list(taxid = taxid, categories = categories, pages = as.list(pages))) |>
    req_timeout(300) |> req_perform() |> resp_body_json()
  # A match with a single candidate is unambiguous; a positive type is a gene/protein of taxid.
  ids <- lapply(ann$entities, function(refs) if (length(refs) == 1 && refs[[1]]$type > 0) refs[[1]]$id)
  sort(unique(unlist(ids)))
}

lists <- list()
for (pdf in list.files("papers", pattern = "\\\\.pdf$", full.names = TRUE)) {   # every PDF in ./papers
  genes <- genes_of(pdf_text(pdf))  # one string per page
  cat(basename(pdf), length(genes), "genes\\n")
  lists[[length(lists) + 1]] <- list(name = tools::file_path_sans_ext(basename(pdf)), genes = as.list(genes))
}

# One Flame workspace with one list per paper (at most 10 lists per request)
flame <- request(paste0(base, "/api/flame")) |>
  req_body_json(list(organism = taxid, lists = head(lists, 10))) |>
  req_perform() |> resp_body_json()
cat("Flame workspace:", flame$url, "\\n")
`
}

function curl(url: string) {
  return `# Genes and chemicals in a text (offsets are JavaScript string indices into each page string)
curl -s ${url}/api/annotate \\
  -H 'Content-Type: application/json' \\
  -d '{"taxid": 9606, "categories": ["protein", "chemical"],
       "pages": ["Aspirin reduces COX-2 expression and activates p53."]}'

# Convert a file to PDF on the server (returns its id, PDF link and, for spreadsheets, its sheets)
curl -s -F file=@paper.pdf ${url}/api/documents

# Gene names from STRING
curl -s ${url}/api/resolve -H 'Content-Type: application/json' \\
  -d '{"taxid": 9606, "ids": ["ENSP00000269305", "ENSP00000356438"]}'

# Send a gene list to Flame 3.0 and get the workspace link
curl -s ${url}/api/flame -H 'Content-Type: application/json' \\
  -d '{"organism": 9606, "lists": [{"name": "paper1", "genes": ["ENSP00000269305", "ENSP00000356438"]}]}'
`
}

const LABEL: Record<Lang, string> = { python: 'Python', r: 'R', curl: 'curl' }

export default function ApiScripts() {
  const [lang, setLang] = useState<Lang>('python')
  const [copied, setCopied] = useState(false)
  const url = serverUrl()
  const code = lang === 'python' ? python(url) : lang === 'r' ? r(url) : curl(url)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard not allowed: the code can still be selected */
    }
  }

  return (
    <Section id="help-api" title="Use OnTheFly from scripts (REST API)">
      <p>
        Everything the web app does goes through a small JSON API, so many files can be processed by a script. The
        examples below annotate every PDF in a folder, print the genes found and send one list per paper to Flame 3.0.
        They use this server ({url}); scripts are subject to the same per-address limits as the web app (e.g. 600 annotation requests per 10 minutes; at most 3,000,000 characters per request), and
        your own server can switch them off (<code>ONTHEFLY_RATE_LIMITS=0</code>).
      </p>
      <div className="api-tabs" role="tablist" aria-label="Language">
        {(Object.keys(LABEL) as Lang[]).map((l) => (
          <button key={l} type="button" role="tab" aria-selected={lang === l} className="api-tab" onClick={() => setLang(l)}>
            {LABEL[l]}
          </button>
        ))}
        <button type="button" className="btn api-copy" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="api-code" tabIndex={0} aria-label={`${LABEL[lang]} example`}>
        <code>{code}</code>
      </pre>
      <ul>
        <li>
          <code>POST /api/annotate</code> takes page texts and returns, per page, the match offsets and, per match, the
          candidate entities (<code>type.id</code>: a positive type is a gene/protein of that organism; −1 chemicals,
          −2 organisms, −21/−22/−23 GO, −25 tissues, −26 diseases, −27 environments).
        </li>
        <li>
          <code>POST /api/documents</code> converts any supported file to PDF (Office, spreadsheets, images with OCR…);
          download it from the returned <code>pdfUrl</code> and extract the page texts as above.
        </li>
        <li>
          The full list of endpoints is in the README on{' '}
          <a href="https://github.com/PavlopoulosLab/OnTheFly#rest-api" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          .
        </li>
      </ul>
    </Section>
  )
}
