import { Fragment, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { useTimeZone } from '../lib/timezone'
import type { SearchPage } from '../lib/types'
import { Icon } from './Icon'

/** Single letters match a large share of the chat and are slow; wait for more. */
const MIN_CHARS = 2
const DEBOUNCE_MS = 250

interface Props {
  open: boolean
  onClose: () => void
  onSelect: (seq: number) => void
  /** Seq of the hit last opened, marked in the list. */
  activeSeq: number | null
  me: string
  participants: string[]
  nameOf: (original: string) => string
}

/** Renders a snippet whose matches are wrapped in \u0002 … \u0003. */
function Snippet({ text }: { text: string }) {
  const [head, ...rest] = text.split('\u0002')
  return (
    <>
      {head}
      {rest.map((chunk, i) => {
        const [hit, tail = ''] = chunk.split('\u0003')
        return (
          <Fragment key={i}>
            <mark>{hit}</mark>
            {tail}
          </Fragment>
        )
      })}
    </>
  )
}

// Stays mounted while closed so the query and results survive jumping back
// and forth between hits and the chat.
export function SearchPanel({ open, onClose, onSelect, activeSeq, me, participants, nameOf }: Props) {
  const [query, setQuery] = useState('')
  const [sender, setSender] = useState('')
  const [result, setResult] = useState<SearchPage | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const { fmt } = useTimeZone()

  const text = query.trim()
  const ready = text.length >= MIN_CHARS

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  useEffect(() => {
    // Below MIN_CHARS stale results are simply not rendered.
    if (!ready) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      setLoading(true)
      api
        .search(text, { sender, signal: ctrl.signal })
        .then((page) => {
          setResult(page)
          setError(null)
        })
        .catch((e: Error) => e.name !== 'AbortError' && setError(e.message))
        .finally(() => !ctrl.signal.aborted && setLoading(false))
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [text, sender, ready])

  const loadMore = () => {
    if (!result?.nextBefore || loading) return
    setLoading(true)
    api
      .search(text, { sender, before: result.nextBefore })
      .then((page) => setResult((prev) => prev && { ...page, hits: [...prev.hits, ...page.hits] }))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }

  let status: string | null = null
  if (!ready) status = text ? `Ketik minimal ${MIN_CHARS} huruf` : 'Cari kata atau kalimat di seluruh percakapan'
  else if (error) status = `Gagal mencari: ${error}`
  else if (!result) status = 'Mencari…'
  else if (result.total === 0) status = 'Tidak ada pesan yang cocok'
  else status = `${result.total.toLocaleString('id-ID')} pesan`

  return (
    <section className="search" hidden={!open} aria-label="Cari pesan">
      <header className="search__bar">
        <button type="button" className="icon-button" aria-label="Tutup pencarian" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <input
          ref={input}
          type="search"
          enterKeyHint="search"
          placeholder="Cari pesan…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
        />
        {query && (
          <button
            type="button"
            className="icon-button"
            aria-label="Hapus kata kunci"
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
          >
            <Icon name="close" size={20} />
          </button>
        )}
      </header>

      <div className="search__filters" role="group" aria-label="Pengirim">
        {['', ...participants].map((p) => (
          <button
            key={p}
            type="button"
            className="chip"
            aria-pressed={sender === p}
            onClick={() => setSender(p)}
          >
            {p ? nameOf(p) : 'Semua'}
          </button>
        ))}
      </div>

      <div className="search__results">
        <p className="search__status" aria-live="polite">
          {status}
        </p>
        {ready &&
          result?.hits.map((h) => (
            <button
              key={h.seq}
              type="button"
              className={`search-hit${h.seq === activeSeq ? ' is-active' : ''}`}
              onClick={() => onSelect(h.seq)}
            >
              <span className="search-hit__top">
                <strong>{h.sender ? (h.sender === me ? 'Kamu' : nameOf(h.sender)) : 'Sistem'}</strong>
                <time dateTime={h.sentAt}>{fmt.listDate(h.sentAt)}</time>
              </span>
              <span className="search-hit__text">
                <Snippet text={h.snippet} />
              </span>
            </button>
          ))}
        {ready && result?.nextBefore != null && (
          <button type="button" className="search__more" onClick={loadMore} disabled={loading}>
            {loading ? 'Memuat…' : 'Muat lebih banyak'}
          </button>
        )}
      </div>
    </section>
  )
}
