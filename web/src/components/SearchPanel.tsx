import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { api } from '../lib/api'
import { SEARCH_SHORTCUT } from '../lib/shortcuts'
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
  /** Changes when the shortcut is pressed; refocuses and selects the query. */
  focusSignal: number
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
export function SearchPanel({ open, onClose, onSelect, focusSignal, activeSeq, me, participants, nameOf }: Props) {
  const [query, setQuery] = useState('')
  const [sender, setSender] = useState('')
  const [result, setResult] = useState<SearchPage | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cursor, setCursor] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const { fmt } = useTimeZone()

  const text = query.trim()
  const ready = text.length >= MIN_CHARS

  // Opening (or the shortcut) selects the old query, so typing starts a new one.
  // Closing releases focus too: a hidden input would still swallow "/".
  useEffect(() => {
    if (open) input.current?.select()
    else input.current?.blur()
  }, [open, focusSignal])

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

  const hits = ready ? (result?.hits ?? []) : []

  // Keyboard: ↑/↓ move through hits, Enter opens, Escape closes.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') return onClose()
    if (!hits.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? Math.min(hits.length - 1, cursor + 1) : Math.max(-1, cursor - 1)
      setCursor(next)
      list.current?.querySelectorAll('.search-hit')[next]?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && cursor >= 0) {
      e.preventDefault()
      onSelect(hits[cursor].seq)
    }
  }

  let status: string | null = null
  if (!ready) status = null
  else if (error) status = `Gagal mencari: ${error}`
  else if (!result) status = 'Mencari…'
  else if (result.total === 0) status = null
  else status = `${result.total.toLocaleString('id-ID')} pesan ditemukan`

  const empty = !ready
    ? { title: text ? `Ketik minimal ${MIN_CHARS} huruf` : 'Cari di seluruh percakapan', sub: 'Kata, kalimat, atau potongan kata. Bisa disaring per pengirim.' }
    : result && result.total === 0 && !error
      ? { title: 'Tidak ada yang cocok', sub: `Belum ada pesan berisi “${text}”${sender ? ` dari ${nameOf(sender)}` : ''}.` }
      : null

  const who = (sender: string | null) => (sender ? (sender === me ? 'Kamu' : nameOf(sender)) : 'Sistem')
  const tone = (sender: string | null) => {
    const i = sender ? participants.indexOf(sender) : -1
    return i >= 0 ? `series-${i + 1}` : 'is-system'
  }

  return (
    <div className="search" hidden={!open} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="search__panel" role="dialog" aria-modal="true" aria-label="Cari pesan">
        <header className="search__bar">
          <label className="search__field">
            <Icon name="search" size={20} />
            <input
              ref={input}
              type="search"
              enterKeyHint="search"
              placeholder="Cari pesan…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setCursor(-1)
              }}
              onKeyDown={onKeyDown}
              aria-controls="search-results"
              aria-activedescendant={cursor >= 0 && hits[cursor] ? `hit-${hits[cursor].seq}` : undefined}
            />
            {loading && <span className="search__spinner" aria-hidden="true" />}
            {query && (
              <button
                type="button"
                className="search__clear"
                aria-label="Hapus kata kunci"
                onClick={() => {
                  setQuery('')
                  setCursor(-1)
                  input.current?.focus()
                }}
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </label>
          <button type="button" className="search__close" onClick={onClose}>
            <span className="search__close-text">Batal</span>
            <kbd>Esc</kbd>
          </button>
        </header>

        <div className="search__filters" role="group" aria-label="Pengirim">
          {['', ...participants].map((p) => (
            <button
              key={p}
              type="button"
              className="chip"
              aria-pressed={sender === p}
              onClick={() => {
                setSender(p)
                setCursor(-1)
                input.current?.focus()
              }}
            >
              {p ? nameOf(p) : 'Semua'}
            </button>
          ))}
        </div>

        <div className="search__results" id="search-results" role="listbox" ref={list}>
          {status && (
            <p className="search__status" aria-live="polite">
              {status}
            </p>
          )}
          {empty && (
            <div className="search__empty">
              <span className="search__empty-icon">
                <Icon name="search" size={22} />
              </span>
              <strong>{empty.title}</strong>
              <small>{empty.sub}</small>
              {!ready && (
                <small className="search__tip">
                  Buka dari mana saja dengan <kbd>{SEARCH_SHORTCUT}</kbd> atau <kbd>/</kbd>
                </small>
              )}
            </div>
          )}
          {hits.map((h, i) => (
            <button
              key={h.seq}
              id={`hit-${h.seq}`}
              type="button"
              role="option"
              aria-selected={i === cursor}
              className={`search-hit${h.seq === activeSeq ? ' is-active' : ''}${i === cursor ? ' is-cursor' : ''}`}
              onClick={() => onSelect(h.seq)}
              onPointerEnter={() => setCursor(i)}
            >
              <span className={`search-hit__avatar ${tone(h.sender)}`} aria-hidden="true">
                {who(h.sender).charAt(0).toUpperCase()}
              </span>
              <span className="search-hit__body">
                <span className="search-hit__top">
                  <strong>{who(h.sender)}</strong>
                  <time dateTime={h.sentAt}>{fmt.listDate(h.sentAt)}</time>
                </span>
                <span className="search-hit__text">
                  <Snippet text={h.snippet} />
                </span>
              </span>
            </button>
          ))}
          {ready && result?.nextBefore != null && (
            <button type="button" className="search__more" onClick={loadMore} disabled={loading}>
              {loading ? 'Memuat…' : 'Muat lebih banyak'}
            </button>
          )}
        </div>

        <footer className="search__hints" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> pilih
          </span>
          <span>
            <kbd>Enter</kbd> buka
          </span>
          <span>
            <kbd>Esc</kbd> tutup
          </span>
        </footer>
      </section>
    </div>
  )
}
