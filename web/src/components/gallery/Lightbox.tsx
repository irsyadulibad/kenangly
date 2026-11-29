import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { useTimeZone } from '../../lib/timezone'
import type { Message } from '../../lib/types'
import { Icon } from '../Icon'
import { RichText } from '../MessageContent'
import { ZoomImage } from './ZoomImage'

const SWIPE_PX = 50
/** Thumbnails rendered on each side of the current one. */
const STRIP_SPAN = 15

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

const fileName = (m: Message) => m.attachment?.filename ?? `media-${m.seq}`

/** Full-screen photo/video viewer. Index order matches the caller's list. */
export function Lightbox({ items, index, onIndex, onClose, onShowInChat, onNeedMore, hasMore = false, me, nameOf }: Props) {
  const { fmt } = useTimeZone()
  const m = items[index]
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [chrome, setChrome] = useState(true)
  const [zoomed, setZoomed] = useState(false)
  const [captionOpen, setCaptionOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canPrev = index > 0
  const canNext = index < items.length - 1 || hasMore

  const go = useCallback(
    (delta: number) => {
      const i = index + delta
      if (i < 0) return
      if (i >= items.length) {
        if (hasMore) onNeedMore?.()
        return
      }
      setCaptionOpen(false)
      onIndex(i)
    },
    [index, items.length, hasMore, onNeedMore, onIndex],
  )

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
  }, [go, onClose])

  // Keep the current thumbnail centred in the strip. Scroll the strip itself:
  // scrollIntoView would also scroll the viewer and shift the whole page.
  useEffect(() => {
    const el = strip.current
    const cur = el?.querySelector<HTMLElement>('.is-current')
    if (!el || !cur) return
    el.scrollTo({ left: cur.offsetLeft - (el.clientWidth - cur.offsetWidth) / 2, behavior: 'smooth' })
  }, [index])

  const toggleChrome = useCallback(() => setChrome((c) => !c), [])

  if (!m) return null
  const a = m.attachment
  const src = a?.available ? api.mediaUrl(a.id) : null
  const who = m.sender === me ? 'Kamu' : m.sender ? nameOf(m.sender) : 'Sistem'
  const canShare = typeof navigator.share === 'function'

  const share = async () => {
    if (!src) return
    try {
      const blob = await fetch(src).then((r) => r.blob())
      const file = new File([blob], fileName(m), { type: blob.type || a?.mimeType || '' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] })
      else await navigator.share({ url: new URL(src, location.href).href })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    }
  }

  const from = Math.max(0, index - STRIP_SPAN)
  const thumbs = items.slice(from, index + STRIP_SPAN + 1)

  return (
    <div
      className={`lightbox${chrome && !zoomed ? '' : ' is-bare'}${chrome ? '' : ' is-full'}`}
      role="dialog"
      aria-modal="true"
      aria-label="Penampil media"
      onPointerDown={(e) => {
        // Scrubbing a video or pressing a button is not a swipe; photos handle their own.
        swipe.current = (e.target as Element).closest('video, button, a, .zoom, .lightbox__strip, .lightbox__caption')
          ? null
          : { x: e.clientX, y: e.clientY }
      }}
      onPointerUp={(e) => {
        const s = swipe.current
        swipe.current = null
        if (!s) return
        const dx = e.clientX - s.x
        const dy = e.clientY - s.y
        if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1)
        else if (dy > 90) onClose()
        else if (Math.hypot(dx, dy) < 8 && (e.target as Element).classList.contains('lightbox__stage')) toggleChrome()
      }}
    >
      {/* Soft, blurred copy of the photo fills the letterbox around it. */}
      {src && m.type !== 'video' && <img key={`bg-${m.seq}`} className="lightbox__ambient" src={src} alt="" aria-hidden="true" />}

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
          <ZoomImage key={m.seq} src={src} alt={m.body ?? ''} onSwipe={go} onTap={toggleChrome} onDismiss={onClose} onZoomChange={setZoomed} />
        )}
      </div>

      <header className="lightbox__bar">
        <button type="button" className="lightbox__btn" aria-label="Tutup" title="Tutup (Esc)" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="lightbox__who">
          <strong>{who}</strong>
          <small>
            {fmt.dayLabel(m.sentAt)} · {fmt.time(m.sentAt)}
          </small>
        </div>
        <span className="lightbox__count">
          {index + 1} / {items.length}
          {hasMore && '+'}
        </span>
        {src && (
          <a className="lightbox__btn" href={src} download={fileName(m)} aria-label="Unduh" title="Unduh">
            <Icon name="download" size={20} />
          </a>
        )}
        {src && canShare && (
          <button type="button" className="lightbox__btn" aria-label="Bagikan" title="Bagikan" onClick={share}>
            <Icon name="share" size={19} />
          </button>
        )}
        {onShowInChat && (
          <button type="button" className="lightbox__chat" onClick={() => onShowInChat(m.seq)}>
            <Icon name="chat" size={16} />
            <span>Lihat di chat</span>
          </button>
        )}
      </header>

      {canPrev && (
        <button type="button" className="lightbox__nav lightbox__nav--prev" aria-label="Sebelumnya" onClick={() => go(-1)}>
          <Icon name="chevronLeft" size={28} />
        </button>
      )}
      {canNext && (
        <button type="button" className="lightbox__nav lightbox__nav--next" aria-label="Berikutnya" onClick={() => go(1)}>
          <Icon name="chevronRight" size={28} />
        </button>
      )}

      <footer className="lightbox__foot">
        {error && <p className="lightbox__error">Gagal membagikan: {error}</p>}
        {m.body && (
          <p
            className={`lightbox__caption${captionOpen ? ' is-open' : ''}`}
            onClick={() => setCaptionOpen(!captionOpen)}
            title={captionOpen ? 'Ringkas' : 'Tampilkan semua'}
          >
            <RichText text={m.body} />
          </p>
        )}
        {items.length > 1 && (
          <div className="lightbox__strip" ref={strip}>
            {thumbs.map((t, k) => {
              const i = from + k
              const ta = t.attachment
              const tsrc = ta?.available ? api.mediaUrl(ta.id) : null
              return (
                <button
                  key={t.seq}
                  type="button"
                  className={`lightbox__thumb${i === index ? ' is-current' : ''}`}
                  aria-label={`Media ${i + 1}`}
                  aria-current={i === index}
                  onClick={() => i !== index && go(i - index)}
                >
                  {!tsrc ? (
                    <Icon name={t.type === 'video' ? 'video' : 'image'} size={16} />
                  ) : t.type === 'video' ? (
                    <>
                      <video src={`${tsrc}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
                      <span className="lightbox__thumb-play">
                        <Icon name="play" size={12} />
                      </span>
                    </>
                  ) : (
                    <img src={tsrc} alt="" loading="lazy" decoding="async" />
                  )}
                </button>
              )
            })}
          </div>
        )}
      </footer>
    </div>
  )
}
