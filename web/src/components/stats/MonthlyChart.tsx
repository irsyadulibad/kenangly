import { useState } from 'react'
import type { MonthStats } from '../../lib/types'
import { compact, month, monthShort, niceMax, num } from './format'

interface Props {
  months: MonthStats[]
  /** Senders in fixed order; index picks the series color. */
  people: string[]
  nameOf: (original: string) => string
}

/** Stacked columns of messages per month, one segment per person. */
export function MonthlyChart({ months, people, nameOf }: Props) {
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(Math.max(...months.map((m) => m.total)))
  const ticks = [0, max / 2, max]
  const peak = months.reduce((a, b) => (b.total > a.total ? b : a), months[0])
  const avg = Math.round(months.reduce((s, m) => s + m.total, 0) / months.length)
  const shown = active != null ? months[active] : null

  return (
    <div className="viz">
      <div className="viz__readout" aria-live="polite">
        {shown ? (
          <>
            <strong>{num(shown.total)}</strong> pesan · {month(shown.month)}
            <span className="viz__readout-series">
              {people.map((p, i) => (
                <span key={p}>
                  <i className={`key key--line series-${i + 1}`} />
                  {nameOf(p)} <strong>{num(shown.counts[p] ?? 0)}</strong>
                </span>
              ))}
            </span>
          </>
        ) : (
          <>
            Rata-rata <strong>{num(avg)}</strong> pesan per bulan · tertinggi {month(peak.month)} (
            {num(peak.total)})
          </>
        )}
      </div>

      <div className="mchart" onPointerLeave={() => setActive(null)}>
        <div className="mchart__plot">
          {ticks.map((t) => (
            <div key={t} className="mchart__grid" style={{ bottom: `${(t / max) * 100}%` }}>
              <span>{compact(t)}</span>
            </div>
          ))}
          <div className="mchart__cols">
            {months.map((m, i) => (
              <button
                key={m.month}
                type="button"
                className={`mchart__col${active === i ? ' is-active' : ''}`}
                aria-label={`${month(m.month)}: ${num(m.total)} pesan`}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onClick={() => setActive(i)}
              >
                <span className="mchart__stack" style={{ height: `${(m.total / max) * 100}%` }}>
                  {people.map((p, pi) =>
                    m.counts[p] ? (
                      <span key={p} className={`series-${pi + 1}`} style={{ flexGrow: m.counts[p] }} />
                    ) : null,
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="mchart__axis" aria-hidden="true">
          {months.map((m) => {
            const mm = Number(m.month.slice(5))
            // Quarter starts only; January also carries the year.
            const label = mm % 3 === 1 ? (mm === 1 ? `${monthShort(m.month)} ’${m.month.slice(2, 4)}` : monthShort(m.month)) : ''
            return <span key={m.month}>{label}</span>
          })}
        </div>
      </div>

      <Legend people={people} nameOf={nameOf} />

      <details className="viz__table">
        <summary>Lihat tabel</summary>
        <table>
          <thead>
            <tr>
              <th>Bulan</th>
              {people.map((p) => (
                <th key={p}>{nameOf(p)}</th>
              ))}
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>{month(m.month)}</td>
                {people.map((p) => (
                  <td key={p}>{num(m.counts[p] ?? 0)}</td>
                ))}
                <td>{num(m.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

export function Legend({ people, nameOf }: { people: string[]; nameOf: (original: string) => string }) {
  return (
    <ul className="legend">
      {people.map((p, i) => (
        <li key={p}>
          <i className={`key series-${i + 1}`} />
          {nameOf(p)}
        </li>
      ))}
    </ul>
  )
}
