// Interactive UpSet plot: one row per document/sheet (its gene count as a bar on the left), one column per
// combination of documents (the number of genes in it as a bar on top, its members as joined dots).
// Clicking a column (or Enter/Space on it) selects it; selected columns become lists to send to Flame.
import { useRef, useState, type KeyboardEvent } from 'react'
import { ExportButton } from '../export/ExportDialog'
import { fmt, Tooltip, usePalette, type TooltipState } from '../stats/charts'
import '../stats/stats.css'

export interface UpsetRow {
  id: string
  name: string
  size: number
}

export interface UpsetColumn {
  key: string
  members: string[]
  size: number
  /** e.g. "Genes only in a.pdf" */
  description: string
  /** First gene names, for the tooltip. */
  preview: string
}

interface UpsetPlotProps {
  rows: UpsetRow[]
  columns: UpsetColumn[]
  selected: ReadonlySet<string>
  onToggle: (key: string) => void
  /** File name base for the image export. */
  fileBase?: string
}

const COL = 24
const ROW = 22
const TOP = 130
const LABEL_TOP = 16
const SETBAR_W = 96
const LABEL_W = 190
const DOT_R = 5.5

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

export default function UpsetPlot({ rows, columns, selected, onToggle, fileBase = 'onthefly_upset' }: UpsetPlotProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const P = usePalette()
  const [hover, setHover] = useState<string | null>(null)
  const [tip, setTip] = useState<TooltipState | null>(null)

  const maxCol = Math.max(1, ...columns.map((c) => c.size))
  const maxRow = Math.max(1, ...rows.map((r) => r.size))
  const x0 = SETBAR_W + LABEL_W
  const y0 = LABEL_TOP + TOP + 8
  const width = x0 + columns.length * COL + 8
  const height = y0 + rows.length * ROW + 6
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]))
  const hovered = columns.find((c) => c.key === hover)
  const barH = (n: number) => Math.max(2, (n / maxCol) * TOP)

  const onKey = (e: KeyboardEvent<SVGGElement>, key: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onToggle(key)
    }
  }

  return (
    <div className="upset-scroll">
      <div className="upset-tools">
        <ExportButton getSvg={() => svgRef.current} fileBase={fileBase} title="UpSet plot of the documents' gene sets" />
      </div>
      <svg
        ref={svgRef}
        className="upset"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={`UpSet plot of ${rows.length} documents/sheets and ${columns.length} combinations`}
      >
        {/* row stripes, set-size bars and names */}
        {rows.map((r, i) => {
          const cy = y0 + i * ROW + ROW / 2
          const w = Math.max(2, (r.size / maxRow) * (SETBAR_W - 40))
          const inHover = hovered?.members.includes(r.id)
          return (
            <g key={r.id}>
              {i % 2 === 0 && <rect x={0} y={cy - ROW / 2} width={width} height={ROW} fill={P.zero} opacity={0.6} />}
              <rect x={SETBAR_W - 6 - w} y={cy - 6} width={w} height={12} rx={2} fill={P.bar} opacity={0.75} />
              <text x={SETBAR_W - 10 - w} y={cy + 4} textAnchor="end" fontSize={10.5} fill={P.ink2}>
                {fmt(r.size)}
              </text>
              <text x={SETBAR_W + 6} y={cy + 4} fontSize={12} fill={P.ink} fontWeight={inHover ? 700 : 400}>
                <title>{r.name}</title>
                {truncate(r.name, 28)}
              </text>
            </g>
          )
        })}

        {/* columns: bar, count, dots, hit area */}
        {columns.map((c, j) => {
          const cx = x0 + j * COL + COL / 2
          const h = barH(c.size)
          const isSel = selected.has(c.key)
          const isHover = hover === c.key
          const idx = c.members.map((id) => rowIndex.get(id)!).sort((a, b) => a - b)
          const yTop = y0 + idx[0] * ROW + ROW / 2
          const yBot = y0 + idx[idx.length - 1] * ROW + ROW / 2
          const fill = isSel ? P.barSelected : P.bar
          return (
            <g
              key={c.key}
              className="upset-col"
              role="button"
              tabIndex={0}
              aria-pressed={isSel}
              aria-label={`${c.description}: ${fmt(c.size)} ${c.size === 1 ? 'gene' : 'genes'}`}
              onClick={() => onToggle(c.key)}
              onKeyDown={(e) => onKey(e, c.key)}
              onMouseEnter={(e) => {
                setHover(c.key)
                setTip({
                  x: e.clientX,
                  y: e.clientY,
                  content: (
                    <>
                      <strong>{c.description}</strong>
                      <div>
                        {fmt(c.size)} {c.size === 1 ? 'gene' : 'genes'}
                      </div>
                      {c.preview && <div className="st-tip-muted">{c.preview}</div>}
                      <div className="st-tip-hint">{isSel ? 'Selected · click to remove' : 'Click to add as a list'}</div>
                    </>
                  ),
                })
              }}
              onMouseMove={(e) => setTip((t) => (t ? { ...t, x: e.clientX, y: e.clientY } : t))}
              onMouseLeave={() => {
                setHover(null)
                setTip(null)
              }}
              onFocus={() => setHover(c.key)}
              onBlur={() => setHover(null)}
            >
              <rect
                x={cx - COL / 2}
                y={0}
                width={COL}
                height={height}
                fill={isHover || isSel ? P.zero : 'transparent'}
                stroke={isSel ? P.select : 'none'}
                strokeWidth={isSel ? 2 : 0}
                rx={4}
              />
              <rect x={cx - 8} y={LABEL_TOP + TOP - h} width={16} height={h} rx={3} fill={fill} />
              <text x={cx} y={LABEL_TOP + TOP - h - 4} textAnchor="middle" fontSize={10} fill={P.ink2}>
                {fmt(c.size)}
              </text>
              {rows.map((r, i) => {
                const member = c.members.includes(r.id)
                return (
                  <circle
                    key={r.id}
                    cx={cx}
                    cy={y0 + i * ROW + ROW / 2}
                    r={DOT_R}
                    fill={member ? (isSel ? P.barSelected : P.ink) : P.surface}
                    stroke={member ? 'none' : P.baseline}
                    strokeWidth={1}
                  />
                )
              })}
              {idx.length > 1 && <line x1={cx} x2={cx} y1={yTop} y2={yBot} stroke={isSel ? P.barSelected : P.ink} strokeWidth={2.5} />}
            </g>
          )
        })}
        <line x1={x0} x2={width - 4} y1={LABEL_TOP + TOP + 0.5} y2={LABEL_TOP + TOP + 0.5} stroke={P.baseline} />
        <text x={x0 - 8} y={LABEL_TOP + TOP - 4} textAnchor="end" fontSize={10.5} fill={P.ink2}>
          genes per combination
        </text>
        <text x={SETBAR_W - 6} y={y0 - 6} textAnchor="end" fontSize={10.5} fill={P.ink2}>
          genes per file
        </text>
      </svg>
      <Tooltip tip={tip} />
    </div>
  )
}
