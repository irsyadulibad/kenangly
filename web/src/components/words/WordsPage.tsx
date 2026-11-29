import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { TrendResult, WordCount } from '../../lib/types'
import { canonicalWord, MAX_TRACKED } from '../../lib/words'
import { Icon } from '../Icon'
import { month, num, pct } from '../stats/format'
import { TrendChart, type TrendLine } from './TrendChart'

interface Props {
  participants: string[]
  nameOf: (original: string) => string
  onClose: () => void
}

/** A tracked word and its color slot (1–5), kept while others are removed. */
interface Tracked {
  word: string
  slot: number
}

const DEFAULT_COUNT = 3

function wordsFromUrl(): Tracked[] {
  const raw = new URLSearchParams(location.search).get('w') ?? ''
  const seen = new Set<string>()
  const out: Tracked[] = []
  for (const w of raw.split(',')) {
    const word = w.trim().toLowerCase()
    const key = canonicalWord(word)
    if (!key || seen.has(key) || /\s/.test(word) || out.length === MAX_TRACKED) continue
    seen.add(key)
    out.push({ word, slot: out.length + 1 })
  }
  return out
}

function setUrlWords(words: Tracked[]) {
  const url = new URL(location.href)
  if (words.length) url.searchParams.set('w', words.map((t) => t.word).join(','))
  else url.searchParams.delete('w')
  history.replaceState(history.state, '', url)
}

/** How often chosen words were used, month by month. */
export function WordsPage({ participants, nameOf, onClose }: Props) {
  const { choice } = useTimeZone()
  const offset = offsetMinutes(choice)
  const [tracked, setTracked] = useState<Tracked[]>(wordsFromUrl)
  const [popular, setPopular] = useState<WordCount[]>([])
  const [trend, setTrend] = useState<TrendResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [hint, setHint] = useState<string | null>(null)
  const [active, setActive] = useState<number | null>(null)
  const [split, setSplit] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // Popular words feed the suggestions, and the first few start an empty tracker.
  useEffect(() => {
    let live = true
    api
      .words()
      .then((d) => {
        if (!live) return
        setPopular(d.top)
        setTracked((t) => (t.length ? t : d.top.slice(0, DEFAULT_COUNT).map((w, i) => ({ word: w.word, slot: i + 1 }))))
      })
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [])

  useEffect(() => setUrlWords(tracked), [tracked])

  const words = useMemo(() => tracked.map((t) => t.word), [tracked])
  useEffect(() => {
    if (!words.length) return
    let live = true
    api
      .wordTrend(words, offset)
      .then((r) => live && (setTrend(r), setError(null)))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [words, offset])

  const change = (next: Tracked[]) => {
    setTracked(next)
    setActive(null)
    if (next.length !== 1) setSplit(false)
  }

  const add = (raw: string) => {
    const word = raw.trim().toLowerCase()
    if (!word) return
    if (/\s/.test(word)) return setHint('Satu kata saja, tanpa spasi.')
    const key = canonicalWord(word)
    if (!key || [...word].length > 40) return setHint('Kata minimal 2 huruf dan maksimal 40.')
    if (tracked.some((t) => canonicalWord(t.word) === key)) return setHint(`“${word}” sudah dilacak.`)
    if (tracked.length >= MAX_TRACKED) return setHint(`Maksimal ${MAX_TRACKED} kata. Hapus salah satu dulu.`)
    const used = new Set(tracked.map((t) => t.slot))
    const slot = [1, 2, 3, 4, 5].find((s) => !used.has(s)) ?? 1
    change([...tracked, { word, slot }])
    setText('')
    setHint(null)
  }

  const remove = (word: string) => change(tracked.filter((t) => t.word !== word))

  // Match each tracked word to its series by canonical key; the API folds variants.
  const rows = useMemo(() => {
    if (!trend) return []
    return tracked
      .map((t) => ({
        t,
        s: trend.series.find((s) => s.key === canonicalWord(t.word)),
      }))
      .filter((r): r is { t: Tracked; s: NonNullable<typeof r.s> } => !!r.s)
  }, [tracked, trend])

  const lines: TrendLine[] =
    split && rows.length === 1
      ? participants.map((p, i) => ({
          id: p,
          label: nameOf(p),
          colorClass: `series-${i + 1}`,
          values: rows[0].s.perSender[p] ?? trend!.months.map(() => 0),
        }))
      : rows.map(({ t, s }) => ({
          id: t.word,
          label: s.word,
          colorClass: `word-${t.slot}`,
          values: s.counts,
        }))

  const stale = trend != null && rows.length !== tracked.length
  const suggestions = popular.filter((w) => !tracked.some((t) => canonicalWord(t.word) === w.key)).slice(0, 10)

  return (
    <div className="stats-page words-page">
      <header className="stats-page__bar">
        <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="chat-header__text">
          <strong>Pelacak kata</strong>
          <small>Seberapa sering sebuah kata dipakai tiap bulan</small>
        </div>
      </header>

      <main className="stats words">
        <section className="stats-card">
          <form
            className="words__add"
            onSubmit={(e) => {
              e.preventDefault()
              add(text)
            }}
          >
            <Icon name="search" size={16} />
            <input
              type="text"
              value={text}
              placeholder={tracked.length >= MAX_TRACKED ? 'Hapus satu kata untuk menambah' : 'Tambah kata, mis. kangen'}
              aria-label="Tambah kata untuk dilacak"
              enterKeyHint="done"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              onChange={(e) => {
                setText(e.target.value)
                setHint(null)
              }}
            />
            <button type="submit" disabled={!text.trim()}>
              Lacak
            </button>
          </form>
          {hint && (
            <p className="words__hint" role="status">
              {hint}
            </p>
          )}

          <ul className="words__chips" aria-label="Kata yang dilacak">
            {tracked.map((t) => (
              <li key={t.word} className="words__chip">
                <i className={`key key--line word-${t.slot}`} aria-hidden="true" />
                {t.word}
                <button type="button" aria-label={`Berhenti melacak ${t.word}`} onClick={() => remove(t.word)}>
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>

          {suggestions.length > 0 && tracked.length < MAX_TRACKED && (
            <div className="words__suggest">
              <span>Coba:</span>
              {suggestions.map((w) => (
                <button key={w.key} type="button" className="chip" onClick={() => add(w.word)}>
                  + {w.word}
                </button>
              ))}
            </div>
          )}
        </section>

        {error && <div className="words__status">Gagal memuat: {error}</div>}
        {!trend && !error && tracked.length > 0 && <div className="words__status">Menghitung…</div>}
        {tracked.length === 0 && popular.length > 0 && <div className="words__status">Tambahkan kata untuk mulai melacak.</div>}

        {trend && rows.length > 0 && (
          <section className={`stats-card${stale ? ' is-stale' : ''}`}>
            <header className="stats-card__head words__chart-head">
              <div>
                <h2>Per bulan</h2>
                <p>Varian ejaan dihitung sama, mis. “sayang”, “sayangg” dan “sayanggg”</p>
              </div>
              {rows.length === 1 && (
                <div className="seg seg--small" role="group" aria-label="Tampilan">
                  <button
                    type="button"
                    className={`seg__btn${split ? '' : ' is-active'}`}
                    aria-pressed={!split}
                    onClick={() => setSplit(false)}
                  >
                    Total
                  </button>
                  <button
                    type="button"
                    className={`seg__btn${split ? ' is-active' : ''}`}
                    aria-pressed={split}
                    onClick={() => setSplit(true)}
                  >
                    Per orang
                  </button>
                </div>
              )}
            </header>

            <div className="viz">
              <div className="viz__readout" aria-live="polite">
                {active != null ? (
                  <>
                    <strong>{month(trend.months[active])}</strong>
                    <span className="viz__readout-series">
                      {[...lines]
                        .sort((a, b) => (b.values[active] ?? 0) - (a.values[active] ?? 0))
                        .map((l) => (
                          <span key={l.id}>
                            <i className={`key key--line ${l.colorClass}`} />
                            {l.label} <strong>{num(l.values[active] ?? 0)}</strong>
                          </span>
                        ))}
                    </span>
                  </>
                ) : (
                  <Peak lines={lines} months={trend.months} />
                )}
              </div>

              <TrendChart months={trend.months} lines={lines} active={active} onActive={setActive} />

              {lines.length > 1 && (
                <ul className="legend">
                  {lines.map((l) => (
                    <li key={l.id}>
                      <i className={`key key--line ${l.colorClass}`} />
                      {l.label}
                    </li>
                  ))}
                </ul>
              )}

              <details className="viz__table">
                <summary>Lihat tabel</summary>
                <table>
                  <thead>
                    <tr>
                      <th>Bulan</th>
                      {lines.map((l) => (
                        <th key={l.id}>{l.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {trend.months.map((m, i) => (
                      <tr key={m}>
                        <td>{month(m)}</td>
                        {lines.map((l) => (
                          <td key={l.id}>{num(l.values[i] ?? 0)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </div>
          </section>
        )}

        {trend && rows.length > 0 && (
          <div className="words__totals">
            {rows.map(({ t, s }) => {
              const peak = s.counts.reduce((b, v, i) => (v > s.counts[b] ? i : b), 0)
              return (
                <section key={t.word} className="stats-card word-total">
                  <header>
                    <i className={`key key--line word-${t.slot}`} aria-hidden="true" />
                    <strong>{s.word}</strong>
                    {s.word !== t.word && <small>dicari: {t.word}</small>}
                  </header>
                  <p className="word-total__count">
                    {num(s.total)}
                    <small> kali</small>
                  </p>
                  {s.total > 0 ? (
                    <>
                      <div
                        className="share-bar word-total__bar"
                        role="img"
                        aria-label={participants.map((p) => `${nameOf(p)} ${pct(sumOf(s.perSender[p]), s.total)}%`).join(', ')}
                      >
                        {participants.map((p, i) =>
                          sumOf(s.perSender[p]) ? (
                            <span key={p} className={`series-${i + 1}`} style={{ flexGrow: sumOf(s.perSender[p]) }} />
                          ) : null,
                        )}
                      </div>
                      <ul className="word-total__who">
                        {participants.map((p, i) => (
                          <li key={p}>
                            <i className={`key series-${i + 1}`} aria-hidden="true" />
                            {nameOf(p)} <strong>{num(sumOf(s.perSender[p]))}</strong>
                          </li>
                        ))}
                      </ul>
                      <p className="word-total__peak">
                        Paling sering {month(trend.months[peak])} ({num(s.counts[peak])})
                      </p>
                    </>
                  ) : (
                    <p className="word-total__peak">Belum pernah dipakai di chat ini.</p>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}

function sumOf(values: number[] | undefined) {
  return values?.reduce((a, b) => a + b, 0) ?? 0
}

/** Default readout: the busiest month across the shown lines. */
function Peak({ lines, months }: { lines: TrendLine[]; months: string[] }) {
  let b: { l: TrendLine; i: number } | null = null
  for (const l of lines) {
    for (let i = 0; i < l.values.length; i++) {
      if (!b || l.values[i] > b.l.values[b.i]) b = { l, i }
    }
  }
  if (!b || b.l.values[b.i] === 0) return <>Belum ada pemakaian di rentang ini.</>
  return (
    <>
      Arahkan atau ketuk grafik untuk melihat per bulan · puncak: <strong>{b.l.label}</strong> di {month(months[b.i])} (
      {num(b.l.values[b.i])})
    </>
  )
}
