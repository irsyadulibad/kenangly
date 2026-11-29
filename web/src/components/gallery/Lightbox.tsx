import { useEffect, useRef } from 'react'
import { api } from '../../lib/api'
import { useTimeZone } from '../../lib/timezone'
import type { Message } from '../../lib/types'
import { Icon } from '../Icon'
import { RichText } from '../MessageContent'
import { ZoomImage } from './ZoomImage'

const SWIPE_PX = 50

interface Props {
  items: Message[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  /** Omitted when the viewer is opened from the chat itself. */
  onShowInChat?: (seq: number) => void
  /** Called when stepping past the last loaded item. */
  onNeedMore?: () => void
  hasMore?: boolean
  me: string
  nameOf: (original: string) => string
}

/** Full-screen photo/video viewer. Index order matches the grid (newest first). */
export function Lightbox({ items, index, onIndex, onClose, onShowInChat, onNeedMore, hasMore = false, me, nameOf }: Props) {
  const { fmt } = useTimeZone()
  const m = items[index]
  const swipeFrom = useRef<number | null>(null)
  const canPrev = index > 0
  const canNext = index < items.length - 1 || hasMore

  const go = (delta: number) => {
    const i = index + delta
    if (i < 0) return
    if (i >= items.length) {
      if (hasMore) onNeedMore?.()
      return
    }
    onIndex(i)
  }

  // Load ahead so "next" never dead-ends at a page boundary.
  useEffect(() => {
    if (index >= items.length - 3 && hasMore) onNeedMore?.()
  }, [index, items.length, hasMore, onNeedMore])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  if (!m) return null
  const a = m.attachment
  const src = a?.available ? api.mediaUrl(a.id) : null
  const who = m.sender === me ? 'Kamu' : m.sender ? nameOf(m.sender) : ''

  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Penampil media"
      onPointerDown={(e) => {
        // Scrubbing a video or pressing a button is not a swipe; photos handle their own.
        swipeFrom.current = (e.target as Element).closest('video, button, .zoom') ? null : e.clientX
      }}
      onPointerUp={(e) => {
        const from = swipeFrom.current
        swipeFrom.current = null
        if (from == null) return
        const dx = e.clientX - from
        if (Math.abs(dx) > SWIPE_PX) go(dx < 0 ? 1 : -1)
      }}
    >
      <header className="lightbox__bar">
        <button type="button" className="icon-button" aria-label="Tutup" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="lightbox__who">
          <strong>{who}</strong>
          <small>
            {fmt.dayLabel(m.sentAt)} · {fmt.time(m.sentAt)}
          </small>
        </div>
        {onShowInChat ? (
          <button type="button" className="lightbox__chat" onClick={() => onShowInChat(m.seq)}>
            Lihat di chat
          </button>
        ) : (
          <span className="lightbox__count">
            {index + 1} / {items.length}
          </span>
        )}
      </header>

      <div className="lightbox__stage">
        {!src ? (
          <div className="lightbox__missing">
            <Icon name={m.type === 'video' ? 'video' : 'image'} size={40} />
            <span>File tidak ditemukan di folder media</span>
          </div>
        ) : m.type === 'video' ? (
          <video key={m.seq} src={src} controls autoPlay playsInline />
        ) : (
          // Keyed so zoom resets when moving to another photo.
          <ZoomImage key={m.seq} src={src} alt={m.body ?? ''} onSwipe={go} />
        )}

        {canPrev && (
          <button type="button" className="lightbox__nav lightbox__nav--prev" aria-label="Sebelumnya" onClick={() => go(-1)}>
            <Icon name="arrowLeft" size={22} />
          </button>
        )}
        {canNext && (
          <button type="button" className="lightbox__nav lightbox__nav--next" aria-label="Berikutnya" onClick={() => go(1)}>
            <Icon name="arrowLeft" size={22} />
          </button>
        )}
      </div>

      {m.body && (
        <p className="lightbox__caption">
          <RichText text={m.body} />
        </p>
      )}
    </div>
  )
}
