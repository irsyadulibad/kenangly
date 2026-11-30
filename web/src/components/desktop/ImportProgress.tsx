import { useEffect, useRef, useState } from 'react'
import { stageLabel, type ImportJob, type Stage } from '../../lib/desktop'
import { Icon } from '../Icon'

interface Props {
  job: ImportJob | null
  /** The stages this import goes through, in order. */
  stages: Stage[]
  /** Buttons under the result (retry, continue…). */
  children?: React.ReactNode
}

/** How much of the bar each stage takes; unzipping a big export dominates. */
const weight: Record<Stage, number> = { copy: 5, unzip: 6, import: 3, link: 1 }

const num = (n: number) => n.toLocaleString('id-ID')

const size = (n: number, unit: number) => (n / unit).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** "1,2 / 2,9 GB" in the total's unit. */
function bytes(done: number, total: number): string {
  const [unit, name] = total >= 2 ** 30 ? [2 ** 30, 'GB'] : total >= 2 ** 20 ? [2 ** 20, 'MB'] : [2 ** 10, 'KB']
  return `${size(done, unit)} / ${size(total, unit)} ${name}`
}

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Where the whole import is, 0–1. Unzipping reports bytes; the other stages
 * don't, so they creep towards the end of their share and never stall.
 */
function target(job: ImportJob | null, stages: Stage[], creep: number): number {
  if (!job) return 0
  if (job.finished && !job.error) return 1
  const total = stages.reduce((s, x) => s + weight[x], 0)
  let done = 0
  for (const s of stages) {
    const w = weight[s] / total
    if (job.steps.some((x) => x.stage === s)) {
      done += w
      continue
    }
    if (job.stage === s) {
      done += w * (s === 'unzip' && job.total > 0 ? job.done / job.total : creep)
    }
    break
  }
  return Math.min(done, 0.995)
}

/** A number that eases towards its target, frame by frame. */
function useEased(value: number, rate = 0.12): number {
  const [shown, setShown] = useState(value)
  const cur = useRef(value)
  useEffect(() => {
    if (reduceMotion()) {
      cur.current = value
      const id = requestAnimationFrame(() => setShown(value))
      return () => cancelAnimationFrame(id)
    }
    let id = 0
    const step = () => {
      const next = cur.current + (value - cur.current) * rate
      cur.current = Math.abs(value - next) < 0.0005 ? value : next
      setShown(cur.current)
      if (cur.current !== value) id = requestAnimationFrame(step)
    }
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
  }, [value, rate])
  return shown
}

/** Counts up from 0 once, for the summary. */
function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (reduceMotion()) {
      const id = requestAnimationFrame(() => setN(to))
      return () => cancelAnimationFrame(id)
    }
    const start = performance.now()
    let id = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 900)
      setN(Math.round(to * (1 - (1 - p) ** 3)))
      if (p < 1) id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [to])
  return <>{num(n)}</>
}

// Chat bubbles drifting up around the ring while it works: left %, delay s,
// duration s, outgoing (green) or not, width rem.
const bubbles = [
  [6, 0, 5.2, false, 3.4],
  [19, 1.4, 6.1, true, 4.4],
  [30, 3.1, 5.6, false, 2.8],
  [64, 0.7, 5.9, true, 3.6],
  [75, 2.3, 5.3, false, 4.6],
  [86, 3.8, 6.4, true, 3],
  [44, 4.6, 5.8, false, 3.8],
  [12, 5.3, 6.2, true, 2.6],
  [56, 2.9, 6.6, false, 3.2],
  [92, 1.1, 5.7, false, 2.4],
] as const

// Confetti when it's done: angle deg, distance px, colour slot.
const confetti = Array.from({ length: 22 }, (_, i) => [(i * 360) / 22 + (i % 3) * 7, 74 + (i % 4) * 16, i % 4] as const)

const R = 54
const CIRC = 2 * Math.PI * R

/** The import's progress: a ring, the stages, and a small party at the end. */
export function ImportProgress({ job, stages, children }: Props) {
  // How far a stage without byte counts has crept: 0 → 0.92, restarting
  // with every stage, so the ring never stalls.
  const [creep, setCreep] = useState(0)
  const running = !!job && !job.finished
  const stage = job?.stage
  useEffect(() => {
    if (!running) return
    const since = performance.now()
    const tick = () => setCreep(0.92 * (1 - Math.exp(-(performance.now() - since) / 2500)))
    const first = window.setTimeout(tick, 0)
    const id = window.setInterval(tick, 200)
    return () => {
      clearTimeout(first)
      clearInterval(id)
    }
  }, [running, stage])

  const finished = !!job?.finished && !job.error
  const failed = !!job?.error
  const pct = useEased(target(job, stages, creep))
  const shown = Math.floor(pct * 100)

  const stepOf = (s: Stage) => job?.steps?.find((x) => x.stage === s)
  const current = job?.stage
  const detail =
    current === 'unzip' && job && job.total > 0
      ? `${stageLabel.unzip} · ${bytes(job.done, job.total)}`
      : current
        ? `${stageLabel[current]}…`
        : finished
          ? 'Semua beres'
          : failed
            ? 'Berhenti karena ada masalah'
            : 'Menyiapkan…'

  const messages = job?.steps.find((x) => x.stage === 'import' || x.stage === 'copy')?.n ?? 0
  const media = stepOf('link')
  const seconds = (job?.steps.reduce((s, x) => s + x.tookMs, 0) ?? 0) / 1000

  return (
    <div className={`imp${running ? ' is-running' : ''}${finished ? ' is-finished' : ''}${failed ? ' is-failed' : ''}`}>
      <div className="imp__visual">
        <div className="imp__bubbles" aria-hidden="true">
          {bubbles.map(([x, delay, dur, out, w], i) => (
            <span
              key={i}
              className={`imp__bubble${out ? ' is-out' : ''}`}
              style={{ '--x': `${x}%`, '--delay': `${delay}s`, '--dur': `${dur}s`, '--w': `${w}rem` } as React.CSSProperties}
            />
          ))}
        </div>

        {finished && (
          <div className="imp__confetti" aria-hidden="true">
            {confetti.map(([a, d, c], i) => (
              <span key={i} className={`c${c}`} style={{ '--a': `${a}deg`, '--d': `${d}px` } as React.CSSProperties} />
            ))}
          </div>
        )}

        <div className="imp__ring">
          <svg viewBox="0 0 128 128" aria-hidden="true">
            <circle className="imp__track" cx="64" cy="64" r={R} />
            <circle
              className="imp__arc"
              cx="64"
              cy="64"
              r={R}
              strokeDasharray={CIRC}
              strokeDashoffset={CIRC * (1 - pct)}
              transform="rotate(-90 64 64)"
            />
          </svg>
          <div
            className="imp__center"
            role="progressbar"
            aria-label="Kemajuan impor"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={shown}
          >
            {finished ? (
              <svg className="imp__done" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            ) : failed ? (
              <Icon name="close" size={40} />
            ) : (
              <>
                <strong>
                  {shown}
                  <small>%</small>
                </strong>
              </>
            )}
          </div>
        </div>
      </div>

      <h1 className="setup__title imp__title" aria-live="polite">
        {finished ? 'Chat siap dibuka' : failed ? 'Impor gagal' : 'Mengimpor chat'}
      </h1>
      <p className="imp__now" aria-live="polite">
        {detail}
      </p>

      <ol className="imp__steps">
        {stages.map((s) => {
          const d = stepOf(s)
          const active = current === s
          return (
            <li key={s} className={d ? 'is-done' : active ? 'is-active' : ''}>
              <span className="imp__mark" aria-hidden="true">
                {d && (
                  <svg viewBox="0 0 24 24">
                    <path d="M6 12.5l4 4L18 8.5" />
                  </svg>
                )}
              </span>
              <span className="imp__label">{stageLabel[s]}</span>
              <small className="imp__meta">{d ? stageDetail(s, d.n, d.missing) : active ? 'sedang berjalan' : ''}</small>
            </li>
          )
        })}
      </ol>

      {finished && (
        <div className="imp__summary">
          <span>
            <strong>
              <CountUp to={messages} />
            </strong>
            pesan
          </span>
          {media && (
            <span>
              <strong>
                <CountUp to={media.n} />
              </strong>
              foto, video & suara
            </span>
          )}
          <span>
            <strong>{seconds < 10 ? seconds.toLocaleString('id-ID', { maximumFractionDigits: 1 }) : Math.round(seconds)}</strong>
            detik
          </span>
        </div>
      )}

      {job?.error && <p className="setup__error">{job.error}</p>}
      {children}
    </div>
  )
}

function stageDetail(s: Stage, n: number, missing?: number): string {
  switch (s) {
    case 'copy':
      return `${num(n)} pesan`
    case 'unzip':
      return n ? `${num(n)} file baru` : 'sudah lengkap'
    case 'import':
      return `${num(n)} pesan`
    case 'link':
      return `${num(n)} file${missing ? ` · ${num(missing)} hilang` : ''}`
  }
}
