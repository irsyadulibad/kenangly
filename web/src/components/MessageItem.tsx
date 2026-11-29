import { memo, useRef, type MouseEvent, type PointerEvent } from 'react'
import { api } from '../lib/api'
import { isJumboEmoji, minutesBetween, type Formatters } from '../lib/format'
import { useTimeZone } from '../lib/timezone'
import type { Message } from '../lib/types'
import { Icon } from './Icon'
import { Album, MessageMedia, RichText, type OpenMedia } from './MessageContent'

/** Consecutive messages from one sender within this window share a group. */
const GROUP_MINUTES = 5

interface Props {
  m: Message
  prev?: Message
  next?: Message
  me: string
  nameOf: (original: string) => string
  /** Flash the row, e.g. after jumping to it from search. */
  highlight?: boolean
  /** Photos/videos shown as one album; m is the first of them. */
  album?: Message[]
  onOpenMedia?: OpenMedia
  /** Shown with a star next to the time. */
  starred?: boolean
  /** Its action menu is open; the bubble is tinted. */
  menuOpen?: boolean
  /** Opens the action menu (long-press, right-click or the hover chevron). */
  onMenu?: MenuOpener
  /** Outside the chat list (starred page): no day separator. */
  standalone?: boolean
}

/** anchor: the bubble, the chevron, or the pointer (zero-size rect) for a right-click. */
export type MenuOpener = (m: Message, album: Message[] | undefined, anchor: DOMRect) => void

const LONG_PRESS_MS = 450
const MOVE_TOLERANCE = 10

/**
 * Long-press (touch) and right-click (mouse) open the menu. The click that
 * ends a long-press is swallowed so it doesn't also open a photo.
 */
function useMenuGestures(open: ((anchor: DOMRect) => void) | null) {
  const timer = useRef(0)
  const start = useRef<{ x: number; y: number } | null>(null)
  const pointer = useRef('mouse')
  const fired = useRef(false)

  const cancel = () => {
    clearTimeout(timer.current)
    start.current = null
  }
  if (!open) return {}
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      pointer.current = e.pointerType
      fired.current = false
      if (e.pointerType === 'mouse') return
      start.current = { x: e.clientX, y: e.clientY }
      const el = e.currentTarget
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        fired.current = true
        start.current = null
        navigator.vibrate?.(12)
        open(el.getBoundingClientRect())
      }, LONG_PRESS_MS)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = start.current
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_TOLERANCE) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault()
      if (fired.current) return
      cancel()
      if (pointer.current === 'mouse') open(new DOMRect(e.clientX, e.clientY, 0, 0))
      else {
        fired.current = true
        open(e.currentTarget.getBoundingClientRect())
      }
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (!fired.current) return
      fired.current = false
      e.preventDefault()
      e.stopPropagation()
    },
  }
}

function sameGroup(fmt: Formatters, a: Message | undefined, b: Message | undefined) {
  return (
    !!a &&
    !!b &&
    a.type !== 'system' &&
    b.type !== 'system' &&
    a.sender === b.sender &&
    fmt.dayKey(a.sentAt) === fmt.dayKey(b.sentAt) &&
    minutesBetween(a.sentAt, b.sentAt) <= GROUP_MINUTES
  )
}

// `who` is "Kamu" when the actor is the current POV.
const systemText: Record<string, (who: string) => string> = {
  blocked: (who) => `${who} memblokir kontak ini`,
  unblocked: (who) => `${who} membuka blokir`,
  pinned: (who) => `${who} menyematkan pesan`,
  security_code_changed: () => 'Kode keamanan berubah',
  meta_ai_notice: () => 'Info Meta AI di chat ini',
}

export const MessageItem = memo(function MessageItem({
  m,
  prev,
  next,
  me,
  nameOf,
  highlight,
  album,
  onOpenMedia,
  starred,
  menuOpen,
  onMenu,
  standalone,
}: Props) {
  const { fmt } = useTimeZone()
  const gestures = useMenuGestures(onMenu && m.type !== 'system' ? (anchor) => onMenu(m, album, anchor) : null)
  const newDay = !standalone && (!prev || fmt.dayKey(prev.sentAt) !== fmt.dayKey(m.sentAt))
  const separator = newDay && (
    <div className="day-separator">
      <span>{fmt.dayLabel(m.sentAt)}</span>
    </div>
  )

  if (m.type === 'system') {
    const who = m.actor === me ? 'Kamu' : m.actor ? nameOf(m.actor) : 'Seseorang'
    const text = (m.event && systemText[m.event]?.(who)) ?? m.body ?? ''
    return (
      <div className={`row${highlight ? ' row--highlight' : ''}`}>
        {separator}
        <div className="system-pill" title={m.body ?? undefined}>
          {text} · {fmt.time(m.sentAt)}
        </div>
      </div>
    )
  }

  const mine = m.sender === me
  // An album's grouping and timestamp follow its last item.
  const tail = album?.at(-1) ?? m
  const first = !sameGroup(fmt, prev, m)
  const last = !sameGroup(fmt, tail, next)
  const side = mine ? 'out' : 'in'
  const rowClass = `row row--${side}${first ? ' row--first' : ''}${last ? ' row--last' : ''}${highlight ? ' row--highlight' : ''}`

  const star = starred && (
    <span className="meta__star" aria-label="Berbintang">
      <Icon name="star" size={11} />
    </span>
  )
  const metaInner = (
    <>
      {star}
      {m.isEdited && <span>diedit</span>}
      <time>{fmt.time(tail.sentAt)}</time>
    </>
  )
  const meta = <span className="meta">{metaInner}</span>
  // Invisible copy at the end of the text reserves room for the absolutely
  // positioned timestamp, so it sits on the last line when there's space.
  const spacer = (
    <span className="meta meta--spacer" aria-hidden="true">
      {metaInner}
    </span>
  )

  // WhatsApp-style chevron shown on hover (mouse only, see CSS).
  const menuButton = onMenu && (
    <button
      type="button"
      className="bubble__menu"
      aria-label="Menu pesan"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onClick={(e) => {
        e.stopPropagation()
        onMenu(m, album, e.currentTarget.getBoundingClientRect())
      }}
    >
      <Icon name="chevronDown" size={18} />
    </button>
  )

  // Big emoji and real stickers float without a bubble.
  const jumbo = m.type === 'text' && m.body != null && isJumboEmoji(m.body)
  // Animated .was stickers are Lottie archives, not images; they fall back to a notice.
  const stickerSrc =
    m.type === 'sticker' && m.attachment?.available && m.attachment.mimeType?.startsWith('image/')
      ? api.mediaUrl(m.attachment.id)
      : null
  if (jumbo || stickerSrc) {
    return (
      <div className={rowClass}>
        {separator}
        <div className={`bare${menuOpen ? ' is-menu' : ''}`} {...gestures}>
          {jumbo ? <span className="jumbo">{m.body}</span> : <img className="sticker" src={stickerSrc!} alt="Stiker" loading="lazy" />}
          {menuButton}
          <span className="meta meta--chip">
            {star}
            {fmt.time(m.sentAt)}
          </span>
        </div>
      </div>
    )
  }

  let content
  switch (m.type) {
    case 'deleted':
      content = (
        <p className="notice">
          <Icon name="ban" size={15} />
          {m.sender === me ? 'Kamu menghapus pesan ini' : 'Pesan ini dihapus'}
          {meta}
        </p>
      )
      break
    case 'unknown':
      content = (
        <p className="notice">
          <Icon name="question" size={15} />
          Pesan tidak tersedia di ekspor
          {meta}
        </p>
      )
      break
    case 'sticker':
      content = (
        <p className="notice">
          <Icon name="sticker" size={15} />
          Stiker
          {meta}
        </p>
      )
      break
    case 'text':
      content = (
        <p className="text">
          <RichText text={m.body ?? ''} />
          {spacer}
          {meta}
        </p>
      )
      break
    default:
      if (album || ((m.type === 'image' || m.type === 'video') && m.attachment?.available && !m.isViewOnce)) {
        // Edge-to-edge media; without a caption the time sits on the photo.
        content = (
          <>
            {album ? <Album items={album} onOpen={onOpenMedia} /> : <MessageMedia m={m} onOpen={onOpenMedia} />}
            {!album && m.body ? (
              <p className="text">
                <RichText text={m.body} />
                {spacer}
                {meta}
              </p>
            ) : (
              <span className="meta meta--overlay">{metaInner}</span>
            )}
          </>
        )
        break
      }
      content = (
        <>
          <MessageMedia m={m} onOpen={onOpenMedia} sender={m.sender ? nameOf(m.sender) : undefined} mine={m.sender === me} />
          {m.body ? (
            <p className="text">
              <RichText text={m.body} />
              {spacer}
              {meta}
            </p>
          ) : (
            <p className="text text--meta-only">
              {spacer}
              {meta}
            </p>
          )}
        </>
      )
  }

  return (
    <div className={rowClass}>
      {separator}
      <div
        className={`bubble bubble--${side}${album ? ' bubble--album' : m.type !== 'text' ? ` bubble--${m.type}` : ''}${menuOpen ? ' is-menu' : ''}`}
        {...gestures}
      >
        {first && !mine && <span className="sender">{nameOf(m.sender!)}</span>}
        {menuButton}
        {content}
      </div>
    </div>
  )
})
