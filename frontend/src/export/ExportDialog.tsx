// "Export image" dialog: format, resolution (always asked), background; shows the resulting pixel and print size.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { EXTENSION, exportImage, FORMAT_LABEL, MAX_PIXELS, MAX_SIDE, rasterSize, svgSize, type ImageFormat } from './imageExport'
import './export.css'

const DPI_CHOICES = [150, 300, 600, 1200]
const PREF_KEY = 'otf.export'

function readPrefs(): { format: ImageFormat; dpi: number; transparent: boolean } {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}')
    return {
      format: (['png', 'jpeg', 'tiff', 'svg'] as ImageFormat[]).includes(p.format) ? p.format : 'png',
      dpi: Number(p.dpi) >= 72 && Number(p.dpi) <= 2400 ? Number(p.dpi) : 300,
      transparent: !!p.transparent,
    }
  } catch {
    return { format: 'png', dpi: 300, transparent: false }
  }
}

function savePrefs(p: { format: ImageFormat; dpi: number; transparent: boolean }) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p))
  } catch {
    /* not remembered */
  }
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** The SVG to export, built for a resolution (e.g. a document page rendered at that resolution); may be async. */
export type SvgSource = (dpi: number) => SVGSVGElement | null | Promise<SVGSVGElement | null>

interface ExportDialogProps {
  getSvg: SvgSource
  /** Size in CSS pixels when known in advance (then getSvg is only called on export). */
  size?: { width: number; height: number }
  fileBase: string
  title: string
  onClose: () => void
}

export function ExportDialog({ getSvg, size: knownSize, fileBase, title, onClose }: ExportDialogProps) {
  const initial = readPrefs()
  const [format, setFormat] = useState<ImageFormat>(initial.format)
  const [dpiChoice, setDpiChoice] = useState<string>(DPI_CHOICES.includes(initial.dpi) ? String(initial.dpi) : 'custom')
  const [customDpi, setCustomDpi] = useState(String(initial.dpi))
  const [transparent, setTransparent] = useState(initial.transparent)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const headingId = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const [svg] = useState(() => {
    if (knownSize) return null
    const r = getSvg(96)
    return r instanceof Promise ? null : r
  })
  const size = knownSize ?? (svg ? svgSize(svg) : null)
  const dpi = dpiChoice === 'custom' ? Number(customDpi) : Number(dpiChoice)
  const dpiValid = Number.isFinite(dpi) && dpi >= 72 && dpi <= 2400
  const px = size && dpiValid ? rasterSize(size.width, size.height, dpi) : null
  const tooLarge = !!px && format !== 'svg' && (px.width > MAX_SIDE || px.height > MAX_SIDE || px.width * px.height > MAX_PIXELS)
  const inches = size && dpiValid ? { w: px!.width / dpi, h: px!.height / dpi } : null
  const canTransparent = format !== 'jpeg'

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('input, select, button')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = async () => {
    if (!dpiValid) return
    setBusy(true)
    setError(null)
    try {
      const el = await getSvg(dpi)
      if (!el) throw new Error('There is nothing to export here.')
      const { blob } = await exportImage(el, format, dpi, transparent && canTransparent ? null : '#ffffff')
      download(blob, `${fileBase}_${format === 'svg' ? 'vector' : `${Math.round(dpi)}dpi`}.${EXTENSION[format]}`)
      savePrefs({ format, dpi, transparent })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The image could not be created.')
    } finally {
      setBusy(false)
    }
  }

  const row = (label: string, control: ReactNode) => (
    <div className="ex-row">
      <span className="ex-label">{label}</span>
      <div className="ex-control">{control}</div>
    </div>
  )

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ex-dialog" role="dialog" aria-modal="true" aria-labelledby={headingId} ref={dialog}>
        <h2 id={headingId}>Export image</h2>
        <p className="modal-lead">{title}</p>
        {!size ? (
          <p className="notice notice-error">There is no chart to export here.</p>
        ) : (
          <>
            {row(
              'Format',
              <div className="ex-formats" role="radiogroup" aria-label="Format">
                {(Object.keys(FORMAT_LABEL) as ImageFormat[]).map((f) => (
                  <label key={f} className={format === f ? 'is-on' : ''}>
                    <input type="radio" name="ex-format" checked={format === f} onChange={() => setFormat(f)} />
                    {FORMAT_LABEL[f]}
                  </label>
                ))}
              </div>,
            )}
            {row(
              'Resolution',
              <div className="ex-dpi">
                <select value={dpiChoice} onChange={(e) => setDpiChoice(e.target.value)} aria-label="Resolution in dots per inch">
                  {DPI_CHOICES.map((d) => (
                    <option key={d} value={d}>
                      {d} dpi{d === 300 ? ' (print, most journals)' : d === 600 ? ' (line art)' : d === 1200 ? ' (fine line art)' : ' (screen, slides)'}
                    </option>
                  ))}
                  <option value="custom">Custom…</option>
                </select>
                {dpiChoice === 'custom' && (
                  <input
                    type="number"
                    min={72}
                    max={2400}
                    step={1}
                    value={customDpi}
                    onChange={(e) => setCustomDpi(e.target.value)}
                    aria-label="Custom resolution in dots per inch"
                  />
                )}
              </div>,
            )}
            {canTransparent &&
              row(
                'Background',
                <label className="ex-check">
                  <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} /> Transparent
                  (otherwise white)
                </label>,
              )}
            <p className="ex-size" aria-live="polite">
              {!dpiValid
                ? 'Enter a resolution between 72 and 2400 dpi.'
                : format === 'svg'
                  ? `Vector image: sharp at any size; printed at ${Math.round(dpi)} dpi it measures ${inches!.w.toFixed(1)} × ${inches!.h.toFixed(1)} in (${(inches!.w * 25.4).toFixed(0)} × ${(inches!.h * 25.4).toFixed(0)} mm).`
                  : `${px!.width.toLocaleString()} × ${px!.height.toLocaleString()} pixels · ${inches!.w.toFixed(1)} × ${inches!.h.toFixed(1)} in (${(inches!.w * 25.4).toFixed(0)} × ${(inches!.h * 25.4).toFixed(0)} mm) at ${Math.round(dpi)} dpi${format === 'tiff' ? ' · uncompressed' : ''}`}
            </p>
            {tooLarge && <p className="notice notice-error">That is more pixels than browsers can draw: choose a lower resolution.</p>}
            {error && (
              <p className="notice notice-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!size || !dpiValid || tooLarge || busy}>
            {busy ? 'Exporting…' : `Export ${FORMAT_LABEL[format].split(' ')[0]}`}
          </button>
        </div>
      </div>
    </div>
  )
}

/** "Export…" button plus its dialog. */
export function ExportButton({
  getSvg,
  size,
  fileBase,
  title,
  className = 'st-btn',
  disabled,
  label = 'Export…',
}: {
  getSvg: SvgSource
  size?: { width: number; height: number } | (() => { width: number; height: number } | undefined)
  fileBase: string
  title: string
  className?: string
  disabled?: boolean
  label?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => setOpen(true)}
        disabled={disabled}
        title="Export as a publication-quality image: PNG, JPEG, TIFF or SVG, at the resolution you choose"
      >
        {label}
      </button>
      {open && (
        <ExportDialog
          getSvg={getSvg}
          size={typeof size === 'function' ? size() : size}
          fileBase={fileBase}
          title={title}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
