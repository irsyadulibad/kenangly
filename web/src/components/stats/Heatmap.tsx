import { useState } from 'react'
import { num } from './format'

const DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu']
const LEVELS = 7

const hourRange = (h: number) => `${String(h).padStart(2, '0')}.00–${String((h + 1) % 24).padStart(2, '0')}.00`

/** Messages by weekday × hour on a one-hue sequential scale. */
export function Heatmap({ data, zone }: { data: number[][]; zone: string }) {
  const [active, setActive] = useState<[number, number] | null>(null)
  const max = Math.max(1, ...data.flat())
  const level = (v: number) => (v === 0 ? 0 : Math.max(1, Math.ceil((v / max) * LEVELS)))

  // Busiest hour overall, for the resting readout.
  const byHour = Array.from({ length: 24 }, (_, h) => data.reduce((s, row) => s + row[h], 0))
  const quiet = byHour.indexOf(Math.min(...byHour))
  const busy = byHour.indexOf(Math.max(...byHour))

  return (
    <div className="viz">
      <div className="viz__readout" aria-live="polite">
        {active ? (
          <>
            <strong>{num(data[active[0]][active[1]])}</strong> pesan · {DAYS[active[0]]}, {hourRange(active[1])}
          </>
        ) : (
          <>
            Paling ramai jam <strong>{hourRange(busy)}</strong>, paling sepi jam {hourRange(quiet)} {zone}
          </>
        )}
      </div>

      <div className="heatmap" role="grid" aria-label="Pesan per hari dan jam" onPointerLeave={() => setActive(null)}>
        {data.map((row, d) => (
          <div key={d} className="heatmap__row" role="row">
            <span className="heatmap__day" role="rowheader">
              {DAYS[d].slice(0, 3)}
            </span>
            {row.map((v, h) => (
              <button
                key={h}
                type="button"
                role="gridcell"
                className={`heatmap__cell seq-${level(v)}${active?.[0] === d && active[1] === h ? ' is-active' : ''}`}
                aria-label={`${DAYS[d]} ${hourRange(h)}: ${num(v)} pesan`}
                onPointerEnter={() => setActive([d, h])}
                onFocus={() => setActive([d, h])}
                onClick={() => setActive([d, h])}
              />
            ))}
          </div>
        ))}
        <div className="heatmap__row heatmap__hours" aria-hidden="true">
          <span className="heatmap__day" />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h}>{h % 6 === 0 ? String(h).padStart(2, '0') : ''}</span>
          ))}
        </div>
      </div>

      <div className="heatmap__legend" aria-hidden="true">
        Sedikit
        {Array.from({ length: LEVELS }, (_, i) => (
          <i key={i} className={`seq-${i + 1}`} />
        ))}
        Banyak
      </div>
    </div>
  )
}
