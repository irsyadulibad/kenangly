import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from './Icon'
import { longDay, month as monthLabel, num } from './stats/format'

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

// Day keys ("YYYY-MM-DD") are calendar dates in the viewer's zone; plain UTC
// arithmetic on them never shifts a day.
const toDate = (key: string) => new Date(`${key}T00:00:00Z`)
const toKey = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (key: string, n: number) => toKey(new Date(toDate(key).getTime() + n * 86_400_000))
const addMonths = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return toKey(d).slice(0, 7)
}
const clamp = (key: string, min: string, max: string) => (key < min ? min : key > max ? max : key)

/** 42 day keys (six weeks, Monday first) covering the month. */
function monthGrid(ym: string): string[] {
  const first = `${ym}-01`
  const lead = (toDate(first).getUTCDay() + 6) % 7 // Monday = 0
  const start = addDays(first, -lead)
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

interface Props {
  /** Day shown as selected and where the picker opens. */
  value: string
  min: string
  max: string
  /** Messages per day, for shading; may arrive after opening. */
  daily: Record<string, number> | null
  onPick: (day: string) => void
  /** Jump to the newest message. */
  onLatest: () => void
  onClose: () => void
}

/** Calendar popover for jumping to a date, shaded by how busy each day was. */
export function DatePicker({ value, min, max, daily, onPick, onLatest, onClose }: Props) {
  const start = clamp(value || max, min, max)
  const [focus, setFocus] = useState(start)
  const [view, setView] = useState(start.slice(0, 7))
  const [mode, setMode] = useState<'days' | 'months'>('days')
  const [hover, setHover] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)

  // Four shading levels by quartile of the busy days, so one huge day
  // doesn't wash out the rest.
  const levels = useMemo(() => {
    if (!daily) return null
    const counts = Object.values(daily).sort((a, b) => a - b)
    const q = (p: number) => counts[Math.floor((counts.length - 1) * p)] ?? 0
    return [q(0.25), q(0.5), q(0.75)]
  }, [daily])
  const level = (n: number) => (!levels || !n ? 0 : n <= levels[0] ? 1 : n <= levels[1] ? 2 : n <= levels[2] ? 3 : 4)

  const monthTotals = useMemo(() => {
    const m: Record<string, number> = {}
    for (const [k, n] of Object.entries(daily ?? {})) m[k.slice(0, 7)] = (m[k.slice(0, 7)] ?? 0) + n
    return m
  }, [daily])

  useEffect(() => {
    grid.current?.querySelector<HTMLButtonElement>('[data-focus="true"]')?.focus()
  }, [focus, view, mode])

  useEffect(() => {
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && onClose()
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [onClose])

  const moveFocus = (key: string) => {
    const k = clamp(key, min, max)
    setFocus(k)
    setView(k.slice(0, 7))
  }

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      return mode === 'months' ? setMode('days') : onClose()
    }
    if (mode !== 'days') return
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (e.key in steps) {
      e.preventDefault()
      moveFocus(addDays(focus, steps[e.key]))
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      const ym = addMonths(focus.slice(0, 7), e.key === 'PageUp' ? -1 : 1)
      const last = Number(addDays(`${addMonths(ym, 1)}-01`, -1).slice(8))
      moveFocus(`${ym}-${String(Math.min(Number(focus.slice(8)), last)).padStart(2, '0')}`)
    }
  }

  const canPrev = view > min.slice(0, 7)
  const canNext = view < max.slice(0, 7)
  const shown = hover ?? focus
  const years = useMemo(() => {
    const out: number[] = []
    for (let y = Number(min.slice(0, 4)); y <= Number(max.slice(0, 4)); y++) out.push(y)
    return out
  }, [min, max])

  return (
    <div ref={root} className="datepicker" role="dialog" aria-label="Lompat ke tanggal" onKeyDown={onKeyDown}>
      <header className="datepicker__head">
        <button
          type="button"
          className="datepicker__title"
          onClick={() => setMode(mode === 'days' ? 'months' : 'days')}
          aria-expanded={mode === 'months'}
        >
          {mode === 'days' ? monthLabel(view) : 'Pilih bulan'}
          <Icon name="chevronRight" size={16} />
        </button>
        {mode === 'days' && (
          <span className="datepicker__nav">
            <button type="button" aria-label="Bulan sebelumnya" disabled={!canPrev} onClick={() => setView(addMonths(view, -1))}>
              <Icon name="chevronLeft" size={20} />
            </button>
            <button type="button" aria-label="Bulan berikutnya" disabled={!canNext} onClick={() => setView(addMonths(view, 1))}>
              <Icon name="chevronRight" size={20} />
            </button>
          </span>
        )}
      </header>

      {mode === 'days' ? (
        <div ref={grid} className="datepicker__grid" role="grid">
          {WEEKDAYS.map((d) => (
            <span key={d} className="datepicker__weekday" role="columnheader">
              {d}
            </span>
          ))}
          {monthGrid(view).map((key) => {
            const inMonth = key.startsWith(view)
            const inRange = key >= min && key <= max
            const n = daily?.[key] ?? 0
            const cls = [
              'datepicker__day',
              `lvl-${level(n)}`,
              !inMonth && 'is-outside',
              key === value && 'is-selected',
              key === max && 'is-last',
            ]
              .filter(Boolean)
              .join(' ')
            return (
              <button
                key={key}
                type="button"
                role="gridcell"
                className={cls}
                disabled={!inRange}
                tabIndex={key === focus ? 0 : -1}
                data-focus={key === focus}
                aria-selected={key === value}
                aria-label={`${longDay(key)}${daily ? ` · ${num(n)} pesan` : ''}`}
                onClick={() => onPick(key)}
                onPointerEnter={() => inRange && setHover(key)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setFocus(key)}
              >
                {Number(key.slice(8))}
              </button>
            )
          })}
        </div>
      ) : (
        <div ref={grid} className="datepicker__months">
          {years.map((y) => (
            <div key={y} className="datepicker__year">
              <span className="datepicker__year-label">{y}</span>
              <div className="datepicker__month-grid">
                {MONTHS.map((label, i) => {
                  const ym = `${y}-${String(i + 1).padStart(2, '0')}`
                  const inRange = ym >= min.slice(0, 7) && ym <= max.slice(0, 7)
                  return (
                    <button
                      key={ym}
                      type="button"
                      className={`datepicker__month${ym === view ? ' is-selected' : ''}`}
                      disabled={!inRange}
                      data-focus={ym === view}
                      title={inRange && monthTotals[ym] ? `${num(monthTotals[ym])} pesan` : undefined}
                      onClick={() => {
                        setView(ym)
                        setFocus(clamp(`${ym}-01`, min, max))
                        setMode('days')
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="datepicker__readout" aria-live="polite">
        {mode === 'days' ? (
          <>
            <span>{longDay(shown)}</span>
            {daily && <strong>{num(daily[shown] ?? 0)} pesan</strong>}
          </>
        ) : (
          <span>Pilih bulan untuk melihat harinya</span>
        )}
      </p>

      <footer className="datepicker__foot">
        <button type="button" onClick={() => onPick(min)}>
          Hari pertama
        </button>
        <span className="datepicker__legend" title="Warna: sepi → ramai" aria-hidden="true">
          {[1, 2, 3, 4].map((l) => (
            <i key={l} className={`lvl-${l}`} />
          ))}
        </span>
        <button type="button" onClick={onLatest}>
          Terbaru
        </button>
      </footer>
    </div>
  )
}
