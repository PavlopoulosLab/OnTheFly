// Chart building blocks for the Statistics tab: plain SVG, no chart library.
// Marks follow the app's data-viz rules: one hue for ranked bars, bars ≤ 24px with a 4px rounded data end and a
// square baseline, values at the bar tip in text ink, a hover tooltip on every mark, and a table view per chart.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { layoutCloud, type CloudWord, type PlacedWord } from './wordcloud'

/** Sequential blue ramp (light → dark), the data-viz reference palette's default sequential hue. */
export const BLUE = ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b']
export const BAR = '#2a78d6'
export const BAR_SELECTED = '#104281'
const INK = '#1c2430'
const INK_2 = '#5f6b7a'
const SURFACE = '#ffffff'
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"

export const fmt = (n: number) => n.toLocaleString('en')

/** Width of an element, kept up to date. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setWidth(Math.floor(el.clientWidth))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

// ------------------------------------------------------------------ tooltip

export interface TooltipState {
  x: number
  y: number
  content: ReactNode
}

export function Tooltip({ tip }: { tip: TooltipState | null }) {
  if (!tip) return null
  const left = Math.min(tip.x + 14, window.innerWidth - 300)
  const top = tip.y + 16 > window.innerHeight - 140 ? tip.y - 120 : tip.y + 16
  return (
    <div className="st-tooltip" role="tooltip" style={{ left, top }}>
      {tip.content}
    </div>
  )
}

// ------------------------------------------------------------------ card

function download(name: string, type: string, data: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function ChartCard({
  title,
  subtitle,
  fileBase,
  csv,
  table,
  controls,
  children,
}: {
  title: string
  subtitle?: ReactNode
  /** File name without extension for downloads. */
  fileBase: string
  /** CSV of the chart's data. */
  csv: () => string
  /** Accessible table view of the same data. */
  table: ReactNode
  controls?: ReactNode
  children: ReactNode
}) {
  const [asTable, setAsTable] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const headingId = useId()
  const downloadSvg = () => {
    const svg = body.current?.querySelector('svg')
    if (!svg) return
    const clone = svg.cloneNode(true) as SVGSVGElement
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    download(`${fileBase}.svg`, 'image/svg+xml', new XMLSerializer().serializeToString(clone))
  }
  return (
    <section className="st-card" aria-labelledby={headingId}>
      <header className="st-card-head">
        <div>
          <h3 id={headingId}>{title}</h3>
          {subtitle && <p className="st-sub">{subtitle}</p>}
        </div>
        <div className="st-actions">
          {controls}
          <button type="button" className="st-btn" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
            {asTable ? 'Chart' : 'Table'}
          </button>
          <button type="button" className="st-btn" onClick={downloadSvg} disabled={asTable} title="Download the chart as SVG">
            SVG
          </button>
          <button
            type="button"
            className="st-btn"
            onClick={() => download(`${fileBase}.csv`, 'text/csv;charset=utf-8', '﻿' + csv())}
            title="Download the data as CSV"
          >
            CSV
          </button>
        </div>
      </header>
      <div ref={body}>{asTable ? <div className="st-table-wrap">{table}</div> : children}</div>
    </section>
  )
}

// ------------------------------------------------------------------ ranked horizontal bars

export interface BarItem {
  key: string
  label: string
  /** Small tag before the label (category), with its highlight colour. */
  tag?: { text: string; color: string }
  value: number
  /** Selection key; null when the item cannot be selected (e.g. ambiguous). */
  selectKey: string | null
  selected: boolean
  tooltip: ReactNode
}

const ROW = 28
const BAR_H = 18

/** A bar path: square at the baseline, 4px rounded data end. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h / 2)
  if (w <= 0) return ''
  return `M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z`
}

export function BarChart({
  items,
  valueName,
  onToggle,
  setTip,
  labelWidth = 230,
}: {
  items: BarItem[]
  /** e.g. "mentions" (used in the accessible name). */
  valueName: string
  onToggle?: (key: string, on: boolean) => void
  setTip: (t: TooltipState | null) => void
  labelWidth?: number
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const max = Math.max(1, ...items.map((i) => i.value))
  const valueWidth = 56
  const plot = Math.max(80, width - labelWidth - valueWidth)
  const height = items.length * ROW + 4
  return (
    <div ref={ref} className="st-chart">
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`Bar chart of ${valueName}`} fontFamily={FONT}>
          <rect width={width} height={height} fill={SURFACE} />
          {/* Baseline */}
          <line x1={labelWidth} x2={labelWidth} y1={0} y2={height} stroke="#c9ced6" strokeWidth={1} />
          {items.map((it, i) => {
            const y = i * ROW + 2
            const w = (it.value / max) * plot
            const selectable = !!onToggle && it.selectKey !== null
            const toggle = () => selectable && onToggle!(it.selectKey!, !it.selected)
            const tagW = it.tag ? Math.min(92, it.tag.text.length * 6.2 + 12) : 0
            const label = truncate(it.label, Math.floor((labelWidth - tagW - 16) / 7))
            return (
              <g
                key={it.key}
                className={`st-mark${selectable ? ' is-selectable' : ''}`}
                role={selectable ? 'checkbox' : 'img'}
                aria-checked={selectable ? it.selected : undefined}
                aria-label={`${it.label}${it.tag ? ` (${it.tag.text})` : ''}: ${fmt(it.value)} ${valueName}${selectable ? (it.selected ? ', selected' : ', click to select') : ''}`}
                tabIndex={selectable ? 0 : -1}
                onClick={toggle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    toggle()
                  }
                }}
                onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, content: it.tooltip })}
                onMouseLeave={() => setTip(null)}
              >
                {/* Hit target: the whole row band. */}
                <rect x={0} y={y - 2} width={width} height={ROW} fill="transparent" />
                {it.tag && (
                  <g>
                    <rect x={4} y={y + 2} width={tagW - 8} height={14} rx={7} fill={it.tag.color} stroke="rgba(31,35,40,0.15)" />
                    <text x={4 + (tagW - 8) / 2} y={y + 12.5} fontSize={9.5} textAnchor="middle" fill={INK}>
                      {truncate(it.tag.text, Math.floor((tagW - 14) / 5.6))}
                    </text>
                  </g>
                )}
                <text x={labelWidth - 8} y={y + BAR_H / 2 + 4.5} fontSize={13} textAnchor="end" fill={INK} fontWeight={it.selected ? 700 : 500}>
                  {it.selected ? '✓ ' : ''}
                  {label}
                </text>
                <path d={barPath(labelWidth + 1, y, Math.max(2, w), BAR_H)} fill={it.selected ? BAR_SELECTED : BAR} />
                <text x={labelWidth + 1 + Math.max(2, w) + 6} y={y + BAR_H / 2 + 4.5} fontSize={12} fill={INK_2}>
                  {fmt(it.value)}
                </text>
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s
}

// ------------------------------------------------------------------ heatmap (terms × documents)

export function Heatmap({
  rowLabels,
  colLabels,
  counts,
  max,
  rowTooltip,
  setTip,
}: {
  rowLabels: string[]
  colLabels: string[]
  counts: number[][]
  max: number
  rowTooltip: (i: number, j: number) => ReactNode
  setTip: (t: TooltipState | null) => void
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const labelW = 170
  const headH = 110
  const cell = Math.max(26, Math.min(56, Math.floor((width - labelW - 8) / Math.max(1, colLabels.length))))
  const w = labelW + cell * colLabels.length + 8
  const h = headH + rowLabels.length * 24 + 4
  const ramp = BLUE
  return (
    <div ref={ref} className="st-chart st-chart-scroll">
      {width > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="group" aria-label="Mentions of each term per document" fontFamily={FONT}>
          <rect width={w} height={h} fill={SURFACE} />
          {colLabels.map((c, j) => (
            <text
              key={c}
              transform={`translate(${labelW + j * cell + cell / 2 + 4},${headH - 6}) rotate(-45)`}
              fontSize={11}
              fill={INK_2}
            >
              <title>{c}</title>
              {truncate(c.includes(' › ') ? c.slice(c.lastIndexOf(' › ') + 3) : c, 20)}
            </text>
          ))}
          {rowLabels.map((r, i) => (
            <g key={r + i}>
              <text x={labelW - 8} y={headH + i * 24 + 16} fontSize={12} textAnchor="end" fill={INK}>
                {truncate(r, 24)}
              </text>
              {colLabels.map((c, j) => {
                const v = counts[i][j]
                const step = v === 0 ? -1 : Math.min(ramp.length - 1, 1 + Math.round(Math.sqrt(v / Math.max(1, max)) * (ramp.length - 2)))
                const fill = step < 0 ? '#f3f5f8' : ramp[step]
                return (
                  <g
                    key={c}
                    onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, content: rowTooltip(i, j) })}
                    onMouseLeave={() => setTip(null)}
                  >
                    <rect x={labelW + j * cell + 1} y={headH + i * 24 + 1} width={cell - 2} height={22} rx={3} fill={fill} />
                    {v > 0 && (
                      <text
                        x={labelW + j * cell + cell / 2}
                        y={headH + i * 24 + 16}
                        fontSize={11}
                        textAnchor="middle"
                        fill={step >= 7 ? '#ffffff' : INK}
                      >
                        {fmt(v)}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          ))}
        </svg>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ word cloud

let measureCtx: CanvasRenderingContext2D | null | undefined
function measureText(text: string, size: number): number {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d')
  if (!measureCtx) return text.length * size * 0.6
  measureCtx.font = `600 ${size}px ${FONT}`
  return measureCtx.measureText(text).width
}

export interface CloudItem extends CloudWord {
  selectKey: string | null
  selected: boolean
  tooltip: ReactNode
}

export function WordCloud({
  items,
  onToggle,
  setTip,
  onDropped,
}: {
  items: CloudItem[]
  onToggle?: (key: string, on: boolean) => void
  setTip: (t: TooltipState | null) => void
  onDropped?: (n: number) => void
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const height = Math.max(260, Math.min(420, Math.round(width * 0.45)))
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items])
  const layout = useMemo(
    () =>
      width > 0
        ? layoutCloud(
            items.map(({ key, text, weight }) => ({ key, text, weight })),
            { width, height, measure: measureText, minSize: 12, maxSize: Math.max(26, Math.min(54, width / 14)) },
          )
        : { placed: [] as PlacedWord[], dropped: [] as CloudWord[] },
    [items, width, height],
  )
  useEffect(() => onDropped?.(layout.dropped.length), [layout.dropped.length, onDropped])
  const wMax = Math.max(1, ...items.map((i) => i.weight))
  // Text needs contrast on white: use the darker half of the ramp (≥ 4.5:1 from step 7).
  const ramp = BLUE.slice(7)
  return (
    <div ref={ref} className="st-chart">
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Word cloud of the most frequent terms" fontFamily={FONT}>
          <rect width={width} height={height} fill={SURFACE} />
          {layout.placed.map((p) => {
            const it = byKey.get(p.key)!
            const selectable = !!onToggle && it.selectKey !== null
            const toggle = () => selectable && onToggle!(it.selectKey!, !it.selected)
            const color = ramp[Math.min(ramp.length - 1, Math.round(Math.sqrt(p.weight / wMax) * (ramp.length - 1)))]
            return (
              <text
                key={p.key}
                x={p.x}
                y={p.y}
                fontSize={p.size}
                fontWeight={600}
                textAnchor="middle"
                dominantBaseline="central"
                fill={it.selected ? '#c2410c' : color}
                textDecoration={it.selected ? 'underline' : undefined}
                className={`st-word${selectable ? ' is-selectable' : ''}`}
                role={selectable ? 'checkbox' : 'img'}
                aria-checked={selectable ? it.selected : undefined}
                aria-label={`${p.text}: ${fmt(p.weight)}${it.selected ? ', selected' : ''}`}
                tabIndex={selectable ? 0 : -1}
                onClick={toggle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    toggle()
                  }
                }}
                onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, content: it.tooltip })}
                onMouseLeave={() => setTip(null)}
              >
                {p.text}
              </text>
            )
          })}
        </svg>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ similarity heatmap (units × units)

/**
 * Colour of a similarity on the blue ramp, scaled to [0, max] (max = the largest similarity between two different
 * documents, so that typical small values still differ). 0 is a light neutral.
 */
export function similarityFill(v: number, max = 1): { fill: string; ink: string } {
  if (v <= 0) return { fill: '#f3f5f8', ink: INK_2 }
  const step = Math.min(BLUE.length - 1, Math.max(0, Math.round((v / Math.max(max, 1e-9)) * (BLUE.length - 1))))
  return { fill: BLUE[step], ink: step >= 7 ? '#ffffff' : INK }
}

/** A similarity for display: "–" for none, "<0.01" for tiny values, else two decimals. */
export function formatSimilarity(v: number): string {
  if (v <= 0) return '–'
  if (v < 0.01) return '<0.01'
  return v.toFixed(2)
}

export function SimilarityHeatmap({
  labels,
  values,
  title,
  selectedCell,
  onCell,
  cellTooltip,
  setTip,
  compact,
  max,
}: {
  labels: string[]
  values: number[][]
  /** Accessible name, e.g. "Similarity of the documents (Jaccard, genes/proteins)". */
  title: string
  selectedCell: [number, number] | null
  onCell: (i: number, j: number) => void
  cellTooltip: (i: number, j: number) => ReactNode
  setTip: (t: TooltipState | null) => void
  /** Smaller labels for small multiples. */
  compact?: boolean
  /** Top of the colour scale (largest off-diagonal value). */
  max: number
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const n = labels.length
  const short = (s: string) => (s.includes(' › ') ? s.slice(s.lastIndexOf(' › ') + 3) : s)
  const labelW = compact ? 110 : 180
  const headH = compact ? 86 : 120
  const cell = Math.max(compact ? 16 : 22, Math.min(64, Math.floor((width - labelW - 10) / Math.max(1, n))))
  const w = labelW + cell * n + 10
  const h = headH + cell * n + 4
  const showValues = cell >= 34
  const fs = compact ? 10 : 11.5
  return (
    <div ref={ref} className="st-chart st-chart-scroll">
      {width > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="group" aria-label={title} fontFamily={FONT}>
          <rect width={w} height={h} fill={SURFACE} />
          {labels.map((l, j) => (
            <text key={`c${j}`} transform={`translate(${labelW + j * cell + cell / 2 + 4},${headH - 6}) rotate(-45)`} fontSize={fs} fill={INK_2}>
              <title>{l}</title>
              {truncate(short(l), compact ? 14 : 22)}
            </text>
          ))}
          {labels.map((l, i) => (
            <text key={`r${i}`} x={labelW - 8} y={headH + i * cell + cell / 2 + 4} fontSize={fs} textAnchor="end" fill={INK}>
              <title>{l}</title>
              {truncate(short(l), compact ? 15 : 26)}
            </text>
          ))}
          {values.map((row, i) =>
            row.map((v, j) => {
              const diag = i === j
              const { fill, ink } = diag ? { fill: '#e6e9ee', ink: INK_2 } : similarityFill(v, max)
              const sel = !!selectedCell && ((selectedCell[0] === i && selectedCell[1] === j) || (selectedCell[0] === j && selectedCell[1] === i))
              return (
                <g
                  key={`${i}-${j}`}
                  className={diag ? undefined : 'st-mark is-selectable'}
                  role={diag ? undefined : 'button'}
                  tabIndex={diag ? -1 : 0}
                  aria-label={diag ? undefined : `${labels[i]} and ${labels[j]}: similarity ${formatSimilarity(v)}. Show shared terms`}
                  onClick={() => !diag && onCell(i, j)}
                  onKeyDown={(e) => {
                    if (!diag && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      onCell(i, j)
                    }
                  }}
                  onMouseMove={(e) => !diag && setTip({ x: e.clientX, y: e.clientY, content: cellTooltip(i, j) })}
                  onMouseLeave={() => setTip(null)}
                >
                  <rect
                    x={labelW + j * cell + 1}
                    y={headH + i * cell + 1}
                    width={cell - 2}
                    height={cell - 2}
                    rx={3}
                    fill={fill}
                    stroke={sel ? '#c2410c' : 'none'}
                    strokeWidth={sel ? 2.5 : 0}
                  />
                  {showValues && !diag && (
                    <text x={labelW + j * cell + cell / 2} y={headH + i * cell + cell / 2 + 4} fontSize={11} textAnchor="middle" fill={ink}>
                      {formatSimilarity(v)}
                    </text>
                  )}
                </g>
              )
            }),
          )}
        </svg>
      )}
    </div>
  )
}

/** Colour scale legend: no shared term → the largest similarity between two different documents. */
export function SimilarityLegend({ max }: { max: number }) {
  return (
    <div className="st-legend">
      <span>none</span>
      <span className="st-legend-bar" aria-hidden="true" style={{ background: `linear-gradient(90deg, #f3f5f8, ${BLUE.join(', ')})` }} />
      <span>{max > 0 ? `${max.toFixed(2)} (most similar pair)` : '0'}</span>
      <span className="st-legend-note">The grey diagonal compares a document with itself.</span>
    </div>
  )
}
