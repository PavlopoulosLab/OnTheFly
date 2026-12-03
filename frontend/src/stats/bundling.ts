// Force-directed edge bundling (Holten & van Wijk, "Force-Directed Edge Bundling for Graph Visualization",
// EuroVis 2009). Every edge becomes a polyline whose inner points are pulled towards the matching points of
// compatible edges (similar length, direction and position), so that parallel links merge into bundles and the
// structure of a dense network becomes readable. Only compatible pairs interact, which keeps it fast enough for
// a few hundred edges.
import type { Point } from './network'

export interface BundleOptions {
  /** Spring stiffness: lower values bundle more strongly. */
  stiffness: number
  /** Edges less compatible than this do not attract each other (0..1). */
  compatibilityThreshold: number
  cycles: number
  initialStep: number
  initialIterations: number
}

export const BUNDLE_LIGHT: BundleOptions = { stiffness: 0.2, compatibilityThreshold: 0.65, cycles: 5, initialStep: 0.1, initialIterations: 60 }
export const BUNDLE_STRONG: BundleOptions = { stiffness: 0.06, compatibilityThreshold: 0.5, cycles: 6, initialStep: 0.1, initialIterations: 80 }

interface Seg {
  p: Point
  q: Point
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const len = (v: Point) => Math.hypot(v.x, v.y)
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y

function project(pt: Point, s: Seg): Point {
  const v = sub(s.q, s.p)
  const l2 = Math.max(1e-9, dot(v, v))
  const t = dot(sub(pt, s.p), v) / l2
  return { x: s.p.x + t * v.x, y: s.p.y + t * v.y }
}

function visibility(a: Seg, b: Seg): number {
  const i0 = project(b.p, a)
  const i1 = project(b.q, a)
  const mid = { x: (i0.x + i1.x) / 2, y: (i0.y + i1.y) / 2 }
  const pm = { x: (a.p.x + a.q.x) / 2, y: (a.p.y + a.q.y) / 2 }
  const d = len(sub(i0, i1))
  if (d < 1e-9) return 0
  return Math.max(0, 1 - (2 * len(sub(pm, mid))) / d)
}

/** Holten's edge compatibility: angle × scale × position × visibility, in [0, 1]. */
export function compatibility(a: Seg, b: Seg): number {
  const va = sub(a.q, a.p)
  const vb = sub(b.q, b.p)
  const la = len(va)
  const lb = len(vb)
  if (la < 1e-6 || lb < 1e-6) return 0
  const angle = Math.abs(dot(va, vb) / (la * lb))
  const avg = (la + lb) / 2
  const scale = 2 / (avg / Math.min(la, lb) + Math.max(la, lb) / avg)
  const ma = { x: (a.p.x + a.q.x) / 2, y: (a.p.y + a.q.y) / 2 }
  const mb = { x: (b.p.x + b.q.x) / 2, y: (b.p.y + b.q.y) / 2 }
  const position = avg / (avg + len(sub(ma, mb)))
  if (angle * scale * position < 0.05) return 0
  return angle * scale * position * Math.min(visibility(a, b), visibility(b, a))
}

/** The bundled polyline of every edge (source and target included), in edge order. */
export function bundleEdges(segments: Seg[], opts: BundleOptions = BUNDLE_LIGHT): Point[][] {
  const n = segments.length
  if (n === 0) return []
  // Compatible partners of each edge; an edge pointing the other way is reversed for the interaction.
  const partners: { j: number; flip: boolean }[][] = segments.map(() => [])
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const c = compatibility(segments[i], segments[j])
      if (c < opts.compatibilityThreshold) continue
      const flip = dot(sub(segments[i].q, segments[i].p), sub(segments[j].q, segments[j].p)) < 0
      partners[i].push({ j, flip })
      partners[j].push({ j: i, flip })
    }
  // Polylines: [p, inner points…, q]
  let lines: Point[][] = segments.map((s) => [s.p, { x: (s.p.x + s.q.x) / 2, y: (s.p.y + s.q.y) / 2 }, s.q])
  let step = opts.initialStep
  let iterations = opts.initialIterations
  for (let cycle = 0; cycle < opts.cycles; cycle++) {
    if (cycle > 0) lines = lines.map(subdivide)
    const inner = lines[0].length - 2
    for (let it = 0; it < iterations; it++) {
      const next = lines.map((line) => line.map((p) => ({ ...p })))
      for (let i = 0; i < n; i++) {
        if (partners[i].length === 0) continue
        const line = lines[i]
        const kp = opts.stiffness / (Math.max(1, len(sub(segments[i].q, segments[i].p))) * (inner + 1))
        for (let k = 1; k <= inner; k++) {
          const p = line[k]
          // spring towards the neighbours on the same edge
          let fx = kp * (line[k - 1].x + line[k + 1].x - 2 * p.x)
          let fy = kp * (line[k - 1].y + line[k + 1].y - 2 * p.y)
          // electrostatic attraction towards the matching point of each compatible edge
          for (const { j, flip } of partners[i]) {
            const other = lines[j]
            const q = other[flip ? other.length - 1 - k : k]
            const dx = q.x - p.x
            const dy = q.y - p.y
            const d = Math.hypot(dx, dy)
            if (d > 1e-6) {
              fx += dx / d
              fy += dy / d
            }
          }
          next[i][k] = { x: p.x + step * fx, y: p.y + step * fy }
        }
      }
      lines = next
    }
    step /= 2
    iterations = Math.max(4, Math.round(iterations * (2 / 3)))
  }
  return lines
}

/** Doubles the number of inner points of a polyline (points evenly spaced along it). */
function subdivide(line: Point[]): Point[] {
  const segs = line.length - 1
  const want = (segs - 1) * 2 + 1 // inner points after doubling
  const total = line.slice(1).reduce((acc, p, i) => acc + len(sub(p, line[i])), 0)
  if (total < 1e-6) return [line[0], ...Array.from({ length: want }, () => ({ ...line[0] })), line[line.length - 1]]
  const stepLen = total / (want + 1)
  const out: Point[] = [line[0]]
  let seg = 0
  let along = 0 // distance into the current segment
  for (let k = 1; k <= want; k++) {
    let remaining = stepLen
    while (seg < segs) {
      const a = line[seg]
      const b = line[seg + 1]
      const sl = len(sub(b, a))
      if (along + remaining <= sl || seg === segs - 1) {
        along += remaining
        const t = sl < 1e-9 ? 0 : Math.min(1, along / sl)
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
        break
      }
      remaining -= sl - along
      along = 0
      seg++
    }
  }
  out.push(line[line.length - 1])
  return out
}

/** A smooth SVG path through the points (Catmull–Rom converted to cubic Béziers). */
export function smoothPath(points: Point[]): string {
  if (points.length < 2) return ''
  const f = (n: number) => Math.round(n * 10) / 10
  let d = `M${f(points[0].x)},${f(points[0].y)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 }
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 }
    d += ` C${f(c1.x)},${f(c1.y)} ${f(c2.x)},${f(c2.y)} ${f(p2.x)},${f(p2.y)}`
  }
  return d
}
