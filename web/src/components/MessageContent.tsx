import { Fragment, type ReactNode } from 'react'
import { api } from '../lib/api'
import { formatBytes } from '../lib/format'
import type { Message } from '../lib/types'
import { Icon, type IconName } from './Icon'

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
export function MessageMedia({ m }: { m: Message }): ReactNode {
  const a = m.attachment
  const src = a?.available ? api.mediaUrl(a.id) : null

  switch (m.type) {
    case 'image':
      if (src) return <img className="media-image" src={src} alt="" loading="lazy" />
      return <Placeholder icon="image" label={m.isViewOnce ? 'Foto sekali lihat' : 'Foto'} detail={a?.filename} />

    case 'video':
      if (src) return <video className="media-video" src={src} controls preload="metadata" />
      return <Placeholder icon="video" label={m.isViewOnce ? 'Video sekali lihat' : 'Video'} detail={a?.filename} />

    case 'video_note':
      return <Placeholder icon="video" label="Pesan video" detail="tidak disertakan dalam ekspor" />

    case 'voice':
    case 'audio':
      if (src) return <audio className="media-audio" src={src} controls preload="none" />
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
