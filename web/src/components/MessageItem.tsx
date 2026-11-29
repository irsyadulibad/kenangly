import { memo } from 'react'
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

export const MessageItem = memo(function MessageItem({ m, prev, next, me, nameOf, highlight, album, onOpenMedia }: Props) {
  const { fmt } = useTimeZone()
  const newDay = !prev || fmt.dayKey(prev.sentAt) !== fmt.dayKey(m.sentAt)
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

  const metaInner = (
    <>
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
        <div className="bare">
          {jumbo ? <span className="jumbo">{m.body}</span> : <img className="sticker" src={stickerSrc!} alt="Stiker" loading="lazy" />}
          <span className="meta meta--chip">{fmt.time(m.sentAt)}</span>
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
      <div className={`bubble bubble--${side}${album ? ' bubble--album' : m.type !== 'text' ? ` bubble--${m.type}` : ''}`}>
        {first && !mine && <span className="sender">{nameOf(m.sender!)}</span>}
        {content}
      </div>
    </div>
  )
})
