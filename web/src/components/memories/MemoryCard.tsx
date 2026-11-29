import { api } from '../../lib/api'
import { useTimeZone } from '../../lib/timezone'
import type { Memory } from '../../lib/types'
import { Icon } from '../Icon'
import { longDay, num } from '../stats/format'

interface Props {
  memory: Memory
  title: string
  /** Senders in fixed order; index picks the series color. */
  participants: string[]
  me: string
  nameOf: (original: string) => string
  onOpenMedia: (index: number) => void
  onShowInChat: (seq: number) => void
  onMakeVideo: () => void
}

/** One day: who talked how much, its photos and a few lines from it. */
export function MemoryCard({ memory: m, title, participants, me, nameOf, onOpenMedia, onShowInChat, onMakeVideo }: Props) {
  const { fmt } = useTimeZone()
  return (
    <article className="stats-card memory">
      <header className="memory__head">
        <span className="memory__title">{title}</span>
        <span className="memory__sub">
          {longDay(m.day)} · {num(m.count)} pesan
        </span>
        <span className="memory__counts">
          {participants
            .filter((p) => m.counts[p])
            .map((p) => (
              <span key={p}>
                <i className={`key series-${participants.indexOf(p) + 1}`} />
                {nameOf(p)} {num(m.counts[p])}
              </span>
            ))}
        </span>
      </header>

      {m.media.length > 0 && (
        <div className="memory__media">
          {m.media.map((msg, i) => (
            <button key={msg.seq} type="button" className="memory__thumb" onClick={() => onOpenMedia(i)} aria-label="Buka foto">
              {msg.type === 'video' ? (
                <>
                  <video src={`${api.mediaUrl(msg.attachment!.id)}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
                  <span className="memory__play">
                    <Icon name="play" size={16} />
                  </span>
                </>
              ) : (
                <img src={api.mediaUrl(msg.attachment!.id)} alt="" loading="lazy" decoding="async" />
              )}
            </button>
          ))}
        </div>
      )}

      {m.highlights.length > 0 && (
        <ul className="memory__lines">
          {m.highlights.map((msg) => (
            <li key={msg.seq} className={msg.sender === me ? 'is-out' : 'is-in'}>
              <button type="button" onClick={() => onShowInChat(msg.seq)} title="Buka di chat">
                {msg.sender !== me && msg.sender && <strong>{nameOf(msg.sender)}</strong>}
                <span>{msg.body}</span>
                <time>{fmt.time(msg.sentAt)}</time>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="memory__actions">
        <button type="button" className="memory__open" onClick={() => onShowInChat(m.firstSeq)}>
          Buka percakapan hari itu ›
        </button>
        <button type="button" className="memory__video" onClick={onMakeVideo}>
          <Icon name="play" size={14} />
          Buat video
        </button>
      </div>
    </article>
  )
}
