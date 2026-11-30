import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { api } from '../lib/api'
import { nowIso } from '../lib/format'
import { offsetMinutes, useTimeZone } from '../lib/timezone'
import { groupRows, isVisual, rowHas, rowLast } from '../lib/rows'
import { isTyping, SEARCH_ARIA_KEYS, SEARCH_SHORTCUT } from '../lib/shortcuts'
import { useStarred } from '../lib/starred'
import type { Message } from '../lib/types'
import { Lightbox } from './gallery/Lightbox'
import { useViewer } from './gallery/useViewer'
import { DatePicker } from './DatePicker'
import { Icon } from './Icon'
import { MessageItem } from './MessageItem'
import { SearchPanel } from './SearchPanel'
import { SettingsMenu } from './SettingsMenu'
import { useMessageMenu, type Notice } from './useMessageMenu'

const PAGE = 150
const HIGHLIGHT_MS = 2500
const NOTICE_MS = 4000
const MEMORY_KEY = 'personal-chat:memory-dismissed'

/** Virtuoso index of the first row in a fresh window; older pages count down from it. */
const BASE_INDEX = 1_000_000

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
  onOpenMemories: () => void
  onOpenStarred: () => void
  /** Set when a PIN lock is on: locks the app now. */
  onLock?: () => void
  /** A message to jump to, requested from outside (a new object each time). */
  jump: { seq: number } | null
  /** Another page sits on top; keyboard shortcuts stay off. */
  covered: boolean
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
  /** Virtuoso index of the first row (see BASE_INDEX). */
  base: number
}

export function ChatView({ me, participants, onChangeMe, names, nameOf, onChangeName, total, firstAt, lastAt, onOpenStats, onOpenMemories, onOpenStarred, onLock, jump, covered }: Props) {
  const [win, setWin] = useState<ChatWindow | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [loadingNewer, setLoadingNewer] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [atBottom, setAtBottom] = useState(true)
  const [highlight, setHighlight] = useState<number | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  // Bumped by the shortcut so an already open search refocuses and selects its query.
  const [searchFocus, setSearchFocus] = useState(0)
  const [pickedDay, setPickedDay] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [daily, setDaily] = useState<{ offset: number; counts: Record<string, number> } | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  // sentAt of the top visible message; its label follows the selected timezone.
  const [floatingAt, setFloatingAt] = useState<string | null>(null)
  const [scrolling, setScrolling] = useState(false)
  const virtuoso = useRef<VirtuosoHandle>(null)
  const { fmt, choice } = useTimeZone()
  const [now] = useState(nowIso)
  const today = fmt.dayKey(now)
  // "1 year ago today" banner; dismissed per day.
  const [memory, setMemory] = useState<{ years: number; count: number } | null>(null)
  const [memoryHidden, setMemoryHidden] = useState(() => localStorage.getItem(MEMORY_KEY) === today)

  useEffect(() => {
    let live = true
    api
      .memories(today, offsetMinutes(choice))
      .then((ms) => live && setMemory(ms[0] ? { years: ms[0].yearsAgo ?? 1, count: ms[0].count } : null))
      .catch(() => live && setMemory(null))
    return () => {
      live = false
    }
  }, [today, choice])

  /** Replaces the window with the newest page, or one around target. */
  const open = useCallback((target: number | null, { align = 'center' as ChatWindow['align'], highlight = true } = {}) => {
    setUrlSeq(target)
    api
      .messages(target == null ? undefined : { around: target }, PAGE)
      .then((page) => {
        setWin((prev) => ({ ...page, target, align, id: (prev?.id ?? 0) + 1, base: BASE_INDEX }))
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

  const messages = useMemo(() => win?.messages ?? [], [win])
  const rows = useMemo(() => groupRows(messages, fmt.dayKey), [messages, fmt])
  // Photos/videos in the loaded window, for swiping in the viewer.
  const visual = useMemo(() => messages.filter(isVisual), [messages])
  const viewer = useViewer()
  const openMedia = viewer.show
  const starred = useStarred()
  const starredSeqs = useMemo(() => new Set(starred.map((e) => e.m.seq)), [starred])
  const menu = useMessageMenu({ me, starred, notify: setNotice, onOpenStarred })

  const loadOlder = useCallback(() => {
    if (!win || loadingOlder || !win.hasOlder || win.messages.length === 0) return
    setLoadingOlder(true)
    api
      .messages({ before: win.messages[0].seq }, PAGE)
      .then((page) =>
        setWin((w) => {
          if (!w) return w
          const messages = [...page.messages, ...w.messages]
          // Prepending must lower the first index by exactly the rows added,
          // or Virtuoso loses the scroll position.
          const added = groupRows(messages, fmt.dayKey).length - groupRows(w.messages, fmt.dayKey).length
          return { ...w, messages, hasOlder: page.hasOlder, base: w.base - added }
        }),
      )
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoadingOlder(false))
  }, [win, loadingOlder, fmt])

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

  // Ctrl/⌘+K anywhere, or "/" when not typing, opens search.
  const viewerOpen = viewer.open != null
  useEffect(() => {
    if (covered || viewerOpen) return
    const onKey = (e: KeyboardEvent) => {
      const combo = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(document.activeElement)
      if (!combo && !slash) return
      e.preventDefault()
      setSearchOpen(true)
      setSearchFocus((n) => n + 1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [covered, viewerOpen])

  const jumpTo = (seq: number) => {
    setSearchOpen(false)
    open(seq)
  }

  const openDatePicker = () => {
    if (pickerOpen) return setPickerOpen(false)
    // Start on the day being looked at.
    setPickedDay(floatingAt ? fmt.dayKey(floatingAt) : '')
    setPickerOpen(true)
    // Per-day counts shade the calendar; the stats endpoint caches them.
    const offset = offsetMinutes(choice)
    if (daily?.offset !== offset) {
      api
        .stats(offset)
        .then((st) => setDaily({ offset, counts: st.daily }))
        .catch(() => {})
    }
  }

  const jumpToDay = (day: string) => {
    setPickedDay(day)
    setPickerOpen(false)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    api
      .seek(fmt.startOfDay(day))
      .then((res) => {
        open(res.seq, { align: 'start', highlight: false })
        if (fmt.dayKey(res.sentAt) !== day) {
          setNotice({ text: `Tidak ada pesan pada ${fmt.dayLabel(fmt.startOfDay(day))}, ditampilkan hari terdekat setelahnya.` })
        }
      })
      .catch((e: Error) => setNotice({ text: `Gagal membuka tanggal: ${e.message}` }))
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
  const target = win.target
  const targetIndex = target == null ? -1 : rows.findIndex((r) => rowHas(r, target))
  const firstItemIndex = win.base
  const viewerIndex = viewer.open == null ? -1 : visual.findIndex((m) => m.seq === viewer.open)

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
            title={`Cari pesan (${SEARCH_SHORTCUT} atau /)`}
            aria-keyshortcuts={SEARCH_ARIA_KEYS}
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen(true)}
          >
            <Icon name="search" size={20} />
          </button>
          <button type="button" className="icon-button" aria-label="Pesan berbintang" title="Pesan berbintang" onClick={onOpenStarred}>
            <Icon name="star" size={20} />
          </button>
          <span className="date-jump">
            <button
              type="button"
              className="icon-button"
              aria-label="Lompat ke tanggal"
              aria-expanded={pickerOpen}
              onClick={openDatePicker}
              onPointerDown={(e) => pickerOpen && e.stopPropagation()}
            >
              <Icon name="calendar" size={20} />
            </button>
            {pickerOpen && firstAt && lastAt && (
              <DatePicker
                value={pickedDay}
                min={fmt.dayKey(firstAt)}
                max={fmt.dayKey(lastAt)}
                daily={daily?.offset === offsetMinutes(choice) ? daily.counts : null}
                onPick={jumpToDay}
                onLatest={() => {
                  setPickerOpen(false)
                  jumpToLatest()
                }}
                onClose={() => setPickerOpen(false)}
              />
            )}
          </span>
          <SettingsMenu
            me={me}
            participants={participants}
            onChangeMe={onChangeMe}
            names={names}
            nameOf={nameOf}
            onChangeName={onChangeName}
            onLock={onLock}
          />
        </div>
      </header>

      {memory && !memoryHidden && (
        <div className="memory-banner">
          <button type="button" className="memory-banner__open" onClick={onOpenMemories}>
            <Icon name="sparkle" size={18} />
            <span>
              <strong>{memory.years} tahun lalu hari ini</strong> · {memory.count.toLocaleString('id-ID')} pesan
            </span>
            <span className="memory-banner__cta">Lihat ›</span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Tutup kenangan hari ini"
            onClick={() => {
              localStorage.setItem(MEMORY_KEY, today)
              setMemoryHidden(true)
            }}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      )}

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
            data={rows}
            firstItemIndex={firstItemIndex}
            initialTopMostItemIndex={
              targetIndex >= 0 ? { index: targetIndex, align: win.align } : rows.length - 1
            }
            computeItemKey={(_, r) => r.m.seq}
            startReached={loadOlder}
            endReached={loadNewer}
            increaseViewportBy={{ top: 1200, bottom: 600 }}
            atBottomStateChange={setAtBottom}
            isScrolling={setScrolling}
            rangeChanged={({ startIndex }) => {
              const r = rows[startIndex - firstItemIndex]
              if (r) setFloatingAt(r.m.sentAt)
            }}
            itemContent={(index, r) => {
              const i = index - firstItemIndex
              const before = rows[i - 1]
              return (
                <MessageItem
                  m={r.m}
                  album={r.album}
                  prev={before && rowLast(before)}
                  next={rows[i + 1]?.m}
                  me={me}
                  nameOf={nameOf}
                  highlight={highlight != null && rowHas(r, highlight)}
                  onOpenMedia={openMedia}
                  starred={r.album ? r.album.every((m) => starredSeqs.has(m.seq)) : starredSeqs.has(r.m.seq)}
                  menuOpen={menu.openSeq === r.m.seq}
                  onMenu={menu.open}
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
            {notice.text}
            {notice.action && (
              <button
                type="button"
                className="toast__action"
                onClick={() => {
                  notice.action!.run()
                  setNotice(null)
                }}
              >
                {notice.action.label}
              </button>
            )}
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

      {menu.element}

      {viewerIndex >= 0 && (
        <Lightbox
          items={visual}
          index={viewerIndex}
          onIndex={(i) => viewer.setOpen(visual[i].seq)}
          onClose={viewer.close}
          me={me}
          nameOf={nameOf}
        />
      )}

      <SearchPanel
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelect={jumpTo}
        focusSignal={searchFocus}
        activeSeq={highlight ?? win.target}
        me={me}
        participants={participants}
        nameOf={nameOf}
      />
    </div>
  )
}
