import { useCallback, useEffect, useRef, useState } from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { api } from '../lib/api'
import { useTimeZone } from '../lib/timezone'
import type { Message } from '../lib/types'
import { Icon } from './Icon'
import { MessageItem } from './MessageItem'
import { SearchPanel } from './SearchPanel'
import { SettingsMenu } from './SettingsMenu'

const PAGE = 150
const HIGHLIGHT_MS = 2500
const NOTICE_MS = 4000

interface Props {
  me: string
  participants: string[]
  onChangeMe: (name: string) => void
  names: Record<string, string>
  nameOf: (original: string) => string
  onChangeName: (original: string, display: string) => void
  total: number
  firstAt: string | null
  lastAt: string | null
  onOpenStats: () => void
  /** A message to jump to, requested from outside (a new object each time). */
  jump: { seq: number } | null
}

/** ?seq=N opens the chat at that message, so a position can be bookmarked. */
function seqFromUrl(): number | null {
  const n = Number(new URLSearchParams(location.search).get('seq'))
  return Number.isInteger(n) && n > 0 ? n : null
}

function setUrlSeq(seq: number | null) {
  const url = new URL(location.href)
  if (seq == null) url.searchParams.delete('seq')
  else url.searchParams.set('seq', String(seq))
  history.replaceState(null, '', url)
}

/** A contiguous slice of the chat; older and newer pages extend it. */
interface ChatWindow {
  messages: Message[]
  hasOlder: boolean
  hasNewer: boolean
  /** Message to open at; null → the end of the window. */
  target: number | null
  /** Where the target lands: centred (search hits) or at the top (dates). */
  align: 'center' | 'start'
  /** Bumped on every jump so Virtuoso remounts at the new position. */
  id: number
}

export function ChatView({ me, participants, onChangeMe, names, nameOf, onChangeName, total, firstAt, lastAt, onOpenStats, jump }: Props) {
  const [win, setWin] = useState<ChatWindow | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [loadingNewer, setLoadingNewer] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [atBottom, setAtBottom] = useState(true)
  const [highlight, setHighlight] = useState<number | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [pickedDay, setPickedDay] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const dateInput = useRef<HTMLInputElement>(null)
  // sentAt of the top visible message; its label follows the selected timezone.
  const [floatingAt, setFloatingAt] = useState<string | null>(null)
  const [scrolling, setScrolling] = useState(false)
  const virtuoso = useRef<VirtuosoHandle>(null)
  const { fmt } = useTimeZone()

  /** Replaces the window with the newest page, or one around target. */
  const open = useCallback((target: number | null, { align = 'center' as ChatWindow['align'], highlight = true } = {}) => {
    setUrlSeq(target)
    api
      .messages(target == null ? undefined : { around: target }, PAGE)
      .then((page) => {
        setWin((prev) => ({ ...page, target, align, id: (prev?.id ?? 0) + 1 }))
        setHighlight(highlight ? target : null)
        setError(null)
      })
      .catch((e: Error) => setError(e.message))
  }, [])

  useEffect(() => open(seqFromUrl()), [open])

  useEffect(() => {
    if (jump) open(jump.seq)
  }, [jump, open])

  useEffect(() => {
    if (highlight == null) return
    const t = setTimeout(() => setHighlight(null), HIGHLIGHT_MS)
    return () => clearTimeout(t)
  }, [highlight])

  useEffect(() => {
    if (notice == null) return
    const t = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(t)
  }, [notice])

  const messages = win?.messages ?? []

  const loadOlder = useCallback(() => {
    if (!win || loadingOlder || !win.hasOlder || win.messages.length === 0) return
    setLoadingOlder(true)
    api
      .messages({ before: win.messages[0].seq }, PAGE)
      .then((page) =>
        setWin((w) => w && { ...w, messages: [...page.messages, ...w.messages], hasOlder: page.hasOlder }),
      )
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoadingOlder(false))
  }, [win, loadingOlder])

  const loadNewer = useCallback(() => {
    if (!win || loadingNewer || !win.hasNewer || win.messages.length === 0) return
    setLoadingNewer(true)
    api
      .messages({ after: win.messages[win.messages.length - 1].seq }, PAGE)
      .then((page) =>
        setWin((w) => w && { ...w, messages: [...w.messages, ...page.messages], hasNewer: page.hasNewer }),
      )
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoadingNewer(false))
  }, [win, loadingNewer])

  const jumpTo = (seq: number) => {
    setSearchOpen(false)
    open(seq)
  }

  const openDatePicker = () => {
    const input = dateInput.current
    if (!input) return
    // Start the picker on the day being looked at.
    const day = floatingAt ? fmt.dayKey(floatingAt) : ''
    // Set the DOM value too: the picker opens before React re-renders.
    input.value = day
    setPickedDay(day)
    try {
      input.showPicker()
    } catch {
      input.focus()
    }
  }

  const jumpToDay = (day: string) => {
    setPickedDay(day)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    api
      .seek(fmt.startOfDay(day))
      .then((res) => {
        open(res.seq, { align: 'start', highlight: false })
        if (fmt.dayKey(res.sentAt) !== day) {
          setNotice(`Tidak ada pesan pada ${fmt.dayLabel(fmt.startOfDay(day))}, ditampilkan hari terdekat setelahnya.`)
        }
      })
      .catch((e: Error) => setNotice(`Gagal membuka tanggal: ${e.message}`))
  }

  const jumpToLatest = () => {
    if (win?.hasNewer) open(null)
    else {
      setUrlSeq(null)
      virtuoso.current?.scrollToIndex({ index: 'LAST', behavior: 'smooth' })
    }
  }

  if (error && !win) return <div className="chat-status">Gagal memuat: {error}</div>
  if (!win) return <div className="chat-status">Memuat percakapan…</div>

  const other = participants.find((p) => p !== me)
  const otherName = other ? nameOf(other) : undefined
  const targetIndex = win.target == null ? -1 : messages.findIndex((m) => m.seq === win.target)
  // seq is contiguous, so it doubles as Virtuoso's absolute index and keeps
  // the scroll position stable when older pages are prepended.
  const firstItemIndex = messages[0]?.seq ?? 0

  return (
    <div className="chat">
      <header className="chat-header">
        <button type="button" className="chat-header__who" onClick={onOpenStats} aria-label="Lihat statistik chat">
          <span className="avatar">{otherName ? [...otherName][0].toUpperCase() : '?'}</span>
          <span className="chat-header__text">
            <strong>{otherName ?? 'Chat'}</strong>
            <small>{total.toLocaleString('id-ID')} pesan · statistik ›</small>
          </span>
        </button>
        <div className="chat-header__actions">
          <button
            type="button"
            className="icon-button"
            aria-label="Cari pesan"
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen(true)}
          >
            <Icon name="search" size={20} />
          </button>
          <span className="date-jump">
            <button type="button" className="icon-button" aria-label="Lompat ke tanggal" onClick={openDatePicker}>
              <Icon name="calendar" size={20} />
            </button>
            <input
              ref={dateInput}
              type="date"
              tabIndex={-1}
              aria-hidden="true"
              min={firstAt ? fmt.dayKey(firstAt) : undefined}
              max={lastAt ? fmt.dayKey(lastAt) : undefined}
              value={pickedDay}
              onChange={(e) => jumpToDay(e.target.value)}
            />
          </span>
          <SettingsMenu
            me={me}
            participants={participants}
            onChangeMe={onChangeMe}
            names={names}
            nameOf={nameOf}
            onChangeName={onChangeName}
          />
        </div>
      </header>

      <div className="chat-body">
        {floatingAt && (
          <div className={`floating-day${scrolling ? ' is-visible' : ''}`}>
            <span>{fmt.dayLabel(floatingAt)}</span>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="chat-status">Belum ada pesan.</div>
        ) : (
          <Virtuoso
            key={win.id}
            ref={virtuoso}
            className="chat-scroller"
            data={messages}
            firstItemIndex={firstItemIndex}
            initialTopMostItemIndex={
              targetIndex >= 0 ? { index: targetIndex, align: win.align } : messages.length - 1
            }
            computeItemKey={(_, m) => m.seq}
            startReached={loadOlder}
            endReached={loadNewer}
            increaseViewportBy={{ top: 1200, bottom: 600 }}
            atBottomStateChange={setAtBottom}
            isScrolling={setScrolling}
            rangeChanged={({ startIndex }) => {
              const m = messages[startIndex - firstItemIndex]
              if (m) setFloatingAt(m.sentAt)
            }}
            itemContent={(index, m) => {
              const i = index - firstItemIndex
              return (
                <MessageItem
                  m={m}
                  prev={messages[i - 1]}
                  next={messages[i + 1]}
                  me={me}
                  nameOf={nameOf}
                  highlight={m.seq === highlight}
                />
              )
            }}
            components={{
              Header: () => (
                <div className="chat-loader">
                  {win.hasOlder ? (loadingOlder ? 'Memuat pesan lama…' : '') : 'Awal percakapan'}
                </div>
              ),
              Footer: () =>
                win.hasNewer ? (
                  <div className="chat-loader">{loadingNewer ? 'Memuat pesan berikutnya…' : ''}</div>
                ) : (
                  <div className="chat-footer-space" />
                ),
            }}
          />
        )}

        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}

        <button
          type="button"
          className={`scroll-bottom${atBottom && !win.hasNewer ? '' : ' is-visible'}`}
          aria-label="Ke pesan terbaru"
          onClick={jumpToLatest}
        >
          <Icon name="arrowDown" size={20} />
        </button>
      </div>

      <SearchPanel
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelect={jumpTo}
        activeSeq={highlight ?? win.target}
        me={me}
        participants={participants}
        nameOf={nameOf}
      />
    </div>
  )
}
