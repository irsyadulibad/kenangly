import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import type { WordCount, WordsResult } from '../../lib/types'
import { Icon } from '../Icon'
import { num } from './format'
import { Legend } from './MonthlyChart'

const SHOWN = 12

interface Props {
  /** Senders in fixed order: index 0 → series 1. */
  participants: string[]
  nameOf: (original: string) => string
  /** Opens the word tracker, optionally on one word. */
  onOpenTracker: (word?: string) => void
}

/** Most used words, together or per person, plus each person's signature words. */
export function WordsCard({ participants, nameOf, onOpenTracker }: Props) {
  const [data, setData] = useState<WordsResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  // null: both together.
  const [tab, setTab] = useState<string | null>(null)
  const [all, setAll] = useState(false)

  useEffect(() => {
    let live = true
    api
      .words()
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [])

  const person = tab ? data?.people.find((p) => p.name === tab) : undefined
  const others = participants.filter((p) => p !== tab).map(nameOf)
  const list = (person ? person.top : data?.top) ?? []
  const max = list[0]?.count ?? 1
  const tabs = [{ key: null, label: 'Berdua' }, ...participants.map((p) => ({ key: p, label: nameOf(p) }))]

  let sub = 'Paling sering diketik, tanpa kata pengisi seperti “yang” atau “aku”'
  if (person) sub = `${num(person.distinct)} kata berbeda dari ${num(person.total)} kata yang diketik`

  return (
    <section className="stats-card words-card">
      <header className="stats-card__head">
        <h2>Kata favorit</h2>
        <p>{sub}</p>
      </header>

      <div className="seg" role="tablist" aria-label="Kata milik">
        {tabs.map((t) => (
          <button
            key={t.key ?? '*'}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`seg__btn${tab === t.key ? ' is-active' : ''}`}
            onClick={() => {
              setTab(t.key)
              setAll(false)
            }}
          >
            {t.key && <i className={`key series-${participants.indexOf(t.key) + 1}`} aria-hidden="true" />}
            {t.label}
          </button>
        ))}
      </div>

      {error && <p className="words-card__status">Gagal memuat kata: {error}</p>}
      {!data && !error && <p className="words-card__status">Menghitung kata…</p>}

      {data && (
        <>
          <ol className="wordlist">
            {list.slice(0, all ? list.length : SHOWN).map((w, i) => (
              <li key={w.key}>
                <button
                  type="button"
                  className="wordlist__row"
                  onClick={() => onOpenTracker(w.word)}
                  title={splitText(w, participants, nameOf) || undefined}
                  aria-label={`${w.word}, ${num(w.count)} kali. Lacak kata ini.`}
                >
                  <span className="wordlist__rank">{i + 1}</span>
                  <span className="wordlist__word">{w.word}</span>
                  <span className="wordlist__track">
                    <span className="wordlist__bar" style={{ width: `${(w.count / max) * 100}%` }}>
                      {person ? (
                        <span className={`series-${participants.indexOf(person.name) + 1}`} style={{ flexGrow: 1 }} />
                      ) : (
                        participants.map((p, pi) =>
                          w.bySender?.[p] ? <span key={p} className={`series-${pi + 1}`} style={{ flexGrow: w.bySender[p] }} /> : null,
                        )
                      )}
                    </span>
                  </span>
                  <span className="wordlist__count">{num(w.count)}</span>
                </button>
              </li>
            ))}
          </ol>

          {list.length > SHOWN && (
            <button type="button" className="stats-more" onClick={() => setAll(!all)} aria-expanded={all}>
              {all ? 'Tampilkan lebih sedikit' : `Lihat ${list.length} kata`}
            </button>
          )}

          {!person && <Legend people={participants} nameOf={nameOf} />}

          {person && person.signature.length > 0 && (
            <div className="signature">
              <h3>
                <Icon name="sparkle" size={16} />
                Kata khas {nameOf(person.name)}
              </h3>
              <p>Jauh lebih sering dipakai {nameOf(person.name)} daripada {others.join(' & ')}</p>
              <ul>
                {person.signature.map((w) => {
                  const mine = w.bySender?.[person.name] ?? w.count
                  const theirs = sumOthers(w, person.name)
                  return (
                    <li key={w.key}>
                      <button
                        type="button"
                        className="signature__chip"
                        onClick={() => onOpenTracker(w.word)}
                        title={splitText(w, participants, nameOf)}
                      >
                        {w.word}
                        <small>
                          {num(mine)} vs {num(theirs)}
                        </small>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </>
      )}

      <button type="button" className="shortcut words-card__open" onClick={() => onOpenTracker()}>
        <span className="shortcut__icon">
          <Icon name="search" size={18} />
        </span>
        <span className="shortcut__text">
          <strong>Pelacak kata</strong>
          <small>Lihat seberapa sering sebuah kata dipakai dari bulan ke bulan</small>
        </span>
        <span className="shortcut__chev" aria-hidden="true">
          ›
        </span>
      </button>
    </section>
  )
}

function sumOthers(w: WordCount, name: string) {
  return Object.entries(w.bySender ?? {}).reduce((s, [k, v]) => (k === name ? s : s + v), 0)
}

function splitText(w: WordCount, participants: string[], nameOf: (n: string) => string) {
  if (!w.bySender) return ''
  return participants.map((p) => `${nameOf(p)} ${num(w.bySender?.[p] ?? 0)}`).join(' · ')
}
