import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { compact, monthShort, niceMax } from '../stats/format'

export interface TrendLine {
  id: string
  label: string
  /** CSS class giving the line its color (word-N or series-N). */
  colorClass: string
  values: number[]
}

interface Props {
  months: string[]
  lines: TrendLine[]
  /** Index of the month under the pointer, or null. */
  active: number | null
  onActive: (i: number | null) => void
}

const H = 220
const PAD = { top: 10, right: 10, bottom: 24, left: 38 }

/** Monthly lines with a crosshair; hover, tap or arrow keys pick a month. */
export function TrendChart({ months, lines, active, onActive }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = months.length
  const max = niceMax(Math.max(1, ...lines.flatMap((l) => l.values)))
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const plotH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW)
  const y = (v: number) => PAD.top + (1 - v / max) * plotH
  const ticks = [0, max / 2, max]

  // Quarter starts when there's room, otherwise only Januaries.
  const step = n > 1 ? plotW / (n - 1) : plotW
  const labelAt = (m: string) => {
    const mm = Number(m.slice(5))
    if (step * 3 >= 34) return mm % 3 === 1
    return mm === 1
  }
  const label = (m: string) => (Number(m.slice(5)) === 1 ? `${monthShort(m)} ’${m.slice(2, 4)}` : monthShort(m))

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const t = n <= 1 ? 0 : Math.round(((e.clientX - r.left) / r.width) * (n - 1))
    onActive(Math.min(n - 1, Math.max(0, t)))
  }

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n }[e.key]
    if (delta == null) return
    e.preventDefault()
    onActive(Math.min(n - 1, Math.max(0, (active ?? (delta > 0 ? -1 : n)) + delta)))
  }

  return (
    <div ref={box} className="trend">
      {width > 0 && n > 0 && (
        <svg
          width={width}
          height={H}
          role="img"
          aria-label={`Grafik pemakaian kata per bulan: ${lines.map((l) => l.label).join(', ')}`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => onActive(null)}
        >
          {ticks.map((t) => (
            <g key={t} className="trend__grid">
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
              <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end">
                {compact(t)}
              </text>
            </g>
          ))}
          {months.map((m, i) =>
            labelAt(m) ? (
              <text key={m} className="trend__axis" x={x(i)} y={H - 6} textAnchor="middle">
                {label(m)}
              </text>
            ) : null,
          )}

          {active != null && <line className="trend__cross" x1={x(active)} x2={x(active)} y1={PAD.top} y2={PAD.top + plotH} />}

          {lines.map((l) => (
            <path
              key={l.id}
              className={`trend__line ${l.colorClass}`}
              d={l.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')}
            />
          ))}

          {active != null &&
            lines.map((l) => <circle key={l.id} className={`trend__dot ${l.colorClass}`} cx={x(active)} cy={y(l.values[active] ?? 0)} r={4} />)}

          {/* Hit area over the whole plot, wider than the thin lines. */}
          <rect
            className="trend__hit"
            x={PAD.left - step / 2}
            y={0}
            width={plotW + step}
            height={PAD.top + plotH}
            onPointerMove={pick}
            onPointerDown={pick}
            onPointerLeave={(e) => e.pointerType === 'mouse' && onActive(null)}
          />
        </svg>
      )}
    </div>
  )
}
