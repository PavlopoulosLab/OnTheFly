// Progress bars: determinate (a fraction), indeterminate (null), and timed ones that show how long a step has
// run against its time limit (conversion and annotation stop after a few minutes).
import { useEffect, useState } from 'react'

/** "1:05" */
export function fmtClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** "2 minutes", "90 seconds" */
export function fmtDuration(seconds: number): string {
  if (seconds >= 60 && seconds % 60 === 0) return seconds === 60 ? '1 minute' : `${seconds / 60} minutes`
  return `${Math.round(seconds)} seconds`
}

export function ProgressBar({ value, label, detail }: { value: number | null; label: string; detail?: string }) {
  const pct = value === null ? null : Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div className="progress-wrap">
      <div
        className={`progress${pct === null ? '' : ' is-determinate'}`}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
        aria-valuetext={detail}
      >
        {pct !== null && <span className="progress-fill" style={{ width: `${pct}%` }} />}
      </div>
      {detail && <span className="progress-detail">{detail}</span>}
    </div>
  )
}

/** Seconds since `startedAt`, updated every second. */
export function useElapsed(startedAt: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  return Math.max(0, (now - startedAt) / 1000)
}

/**
 * A step with a time limit. With `total` > 1 parts (e.g. batches of a long document) the bar shows the parts
 * done; otherwise it shows the time used of the limit.
 */
export function TimedProgress({
  label,
  startedAt,
  limitS,
  done = 0,
  total = 1,
}: {
  label: string
  startedAt: number
  limitS: number
  done?: number
  total?: number
}) {
  const elapsed = useElapsed(startedAt)
  const parts = total > 1 ? `part ${Math.min(done + 1, total)} of ${total} · ` : ''
  const value = total > 1 ? done / total : Math.min(1, elapsed / limitS)
  return <ProgressBar value={value} label={label} detail={`${label} ${parts}${fmtClock(elapsed)} (stops at ${fmtClock(limitS)})`} />
}
