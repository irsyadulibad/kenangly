import { Fragment, type CSSProperties, type ReactNode } from 'react'
import { api } from '../lib/api'
import { clock, formatBytes } from '../lib/format'
import type { Attachment, Message } from '../lib/types'
import { Icon, type IconName } from './Icon'
import { VoicePlayer } from './VoicePlayer'

/** Opens the full-screen viewer at a message. */
export type OpenMedia = (seq: number) => void

// Like WhatsApp, very tall or very wide media is cropped to these bounds.
const MIN_RATIO = 0.7
const MAX_RATIO = 1.9

/** Aspect ratio box for a photo/video, known before it loads when probed. */
function frameStyle(a: Attachment | null | undefined): CSSProperties {
  const r = a?.width && a.height ? a.width / a.height : 1
  return { aspectRatio: String(Math.min(MAX_RATIO, Math.max(MIN_RATIO, r))) }
}

/** A photo or a video poster frame filling its box; tapping opens the viewer. */
export function MediaThumb({ m, onOpen, square }: { m: Message; onOpen?: OpenMedia; square?: boolean }) {
  const a = m.attachment!
  const src = api.mediaUrl(a.id)
  const video = m.type === 'video'
  return (
    <button
      type="button"
      className="media-frame"
      style={square ? undefined : frameStyle(a)}
      aria-label={video ? 'Buka video' : 'Buka foto'}
      onClick={() => onOpen?.(m.seq)}
    >
      {video ? (
        // #t= makes browsers paint a frame instead of a black box.
        <video src={`${src}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
      ) : (
        <img src={src} alt="" loading="lazy" decoding="async" />
      )}
      {video && (
        <>
          <span className="media-frame__play">
            <Icon name="play" size={26} />
          </span>
          {a.duration != null && (
            <span className="media-frame__dur">
              <Icon name="video" size={13} />
              {clock(a.duration)}
            </span>
          )}
        </>
      )}
    </button>
  )
}

/** 2×2 grid of the first photos; the fourth tile shows how many more there are. */
export function Album({ items, onOpen }: { items: Message[]; onOpen?: OpenMedia }) {
  const extra = items.length - 4
  return (
    <div className="album">
      {items.slice(0, 4).map((m, i) => (
        <div key={m.seq} className="album__cell">
          <MediaThumb m={m} onOpen={onOpen} square />
          {i === 3 && extra > 0 && (
            <button type="button" className="album__more" onClick={() => onOpen?.(m.seq)} aria-label={`${extra} lainnya`}>
              +{extra}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

const urlRe = /(https?:\/\/[^\s]+)/g

/** Renders text with clickable links; newlines are kept by CSS (pre-wrap). */
export function RichText({ text }: { text: string }) {
  const parts = text.split(urlRe)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <a key={i} href={p} target="_blank" rel="noreferrer">
            {p}
          </a>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  )
}

function Placeholder({ icon, label, detail }: { icon: IconName; label: string; detail?: string }) {
  return (
    <div className="media-placeholder">
      <span className="media-placeholder__icon">
        <Icon name={icon} size={20} />
      </span>
      <span className="media-placeholder__text">
        <span>{label}</span>
        {detail && <small>{detail}</small>}
      </span>
    </div>
  )
}

function Card({ icon, title, detail, href }: { icon: IconName; title: string; detail?: string; href?: string }) {
  const inner = (
    <>
      <span className="card__icon">
        <Icon name={icon} size={22} />
      </span>
      <span className="card__text">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </>
  )
  return href ? (
    <a className="card" href={href} target="_blank" rel="noreferrer">
      {inner}
    </a>
  ) : (
    <div className="card">{inner}</div>
  )
}

/** The type-specific part of a bubble (media, card, notice). Text/caption is rendered by the caller. */
export function MessageMedia({
  m,
  onOpen,
  sender,
  mine = false,
}: {
  m: Message
  onOpen?: OpenMedia
  /** Display name of the sender, for the voice note avatar. */
  sender?: string
  mine?: boolean
}): ReactNode {
  const a = m.attachment
  const src = a?.available ? api.mediaUrl(a.id) : null

  switch (m.type) {
    case 'image':
      if (src && !m.isViewOnce) return <MediaThumb m={m} onOpen={onOpen} />
      return <Placeholder icon="image" label={m.isViewOnce ? 'Foto sekali lihat' : 'Foto'} detail={a?.filename} />

    case 'video':
      if (src && !m.isViewOnce) return <MediaThumb m={m} onOpen={onOpen} />
      return <Placeholder icon="video" label={m.isViewOnce ? 'Video sekali lihat' : 'Video'} detail={a?.filename} />

    case 'video_note':
      return <Placeholder icon="video" label="Pesan video" detail="tidak disertakan dalam ekspor" />

    case 'voice':
    case 'audio':
      if (src) return <VoicePlayer src={src} duration={a?.duration ?? null} sender={sender} mine={mine} />
      return (
        <Placeholder
          icon="mic"
          label={m.isViewOnce ? 'Pesan suara sekali dengar' : m.type === 'voice' ? 'Pesan suara' : 'Audio'}
          detail={m.isOmitted ? 'tidak disertakan dalam ekspor' : a?.filename}
        />
      )

    case 'document':
      return (
        <Card
          icon="file"
          title={a?.filename ?? 'Dokumen'}
          detail={[a?.mimeType, formatBytes(a?.size ?? null)].filter(Boolean).join(' · ') || 'Dokumen'}
          href={src ?? undefined}
        />
      )

    case 'contact':
      return <Card icon="user" title={a?.filename.replace(/\.vcf$/i, '') ?? 'Kontak'} detail="Kontak" href={src ?? undefined} />

    case 'location':
      return (
        <Card
          icon="pin"
          title="Lokasi"
          detail={m.latitude != null ? `${m.latitude.toFixed(5)}, ${m.longitude?.toFixed(5)}` : undefined}
          href={m.latitude != null ? `https://maps.google.com/?q=${m.latitude},${m.longitude}` : undefined}
        />
      )

    case 'media_omitted':
      return <Placeholder icon="eyeOff" label="Media" detail="tidak disertakan dalam ekspor" />

    default:
      return null
  }
}
