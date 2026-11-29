import { api } from '../../lib/api'
import { useTimeZone } from '../../lib/timezone'
import type { Memory } from '../../lib/types'
import { Icon } from '../Icon'
import { longDay, num, pct } from '../stats/format'

/** Photos shown in the collage; the last tile says how many more there are. */
const COLLAGE = 4

interface Props {
  memory: Memory
  title: string
  /** Optional ribbon above the title, e.g. "Hari pertama". */
  badge?: string
  /** Senders in fixed order; index picks the series color. */
  participants: string[]
  me: string
  nameOf: (original: string) => string
  onOpenMedia: (index: number) => void
  onShowInChat: (seq: number) => void
  onMakeVideo: () => void
}

/** One day: who talked how much, its photos and a few lines from it. */
export function MemoryCard({ memory: m, title, badge, participants, me, nameOf, onOpenMedia, onShowInChat, onMakeVideo }: Props) {
  const { fmt } = useTimeZone()
  const people = participants.filter((p) => m.counts[p])
  const senders = people.reduce((s, p) => s + m.counts[p], 0) || 1
  const shown = m.media.slice(0, COLLAGE)
  const more = m.media.length - shown.length

  return (
    <article className={`stats-card memory${badge ? ' memory--special' : ''}`}>
      <header className="memory__head">
        {badge && (
          <span className="memory__badge">
            <Icon name="sparkle" size={13} />
            {badge}
          </span>
        )}
        <span className="memory__title">{title}</span>
        <span className="memory__sub">
          {longDay(m.day)} · <strong>{num(m.count)}</strong> pesan
        </span>
      </header>

      {people.length > 0 && (
        <div className="memory__share">
          <div className="memory__bar" role="img" aria-label={people.map((p) => `${nameOf(p)} ${num(m.counts[p])} pesan`).join(', ')}>
            {people.map((p) => (
              <span key={p} className={`series-${participants.indexOf(p) + 1}`} style={{ flexGrow: m.counts[p] }} />
            ))}
          </div>
          <div className="memory__legend">
            {people.map((p) => (
              <span key={p}>
                <i className={`key series-${participants.indexOf(p) + 1}`} />
                {nameOf(p)}
                <b>{num(m.counts[p])}</b>
                <small>{pct(m.counts[p], senders)}%</small>
              </span>
            ))}
          </div>
        </div>
      )}

      {shown.length > 0 && (
        <div className={`memory__media memory__media--${shown.length}`}>
          {shown.map((msg, i) => (
            <button key={msg.seq} type="button" className="memory__thumb" onClick={() => onOpenMedia(i)} aria-label={msg.type === 'video' ? 'Buka video' : 'Buka foto'}>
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
              {more > 0 && i === shown.length - 1 && <span className="memory__more">+{more}</span>}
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
        <button type="button" className="memory__open" onClick={() => onShowInChat(m.firstSeq)} title="Buka percakapan hari itu">
          <Icon name="chat" size={16} />
          Buka chat
        </button>
        <button type="button" className="memory__video" onClick={onMakeVideo}>
          <Icon name="play" size={14} />
          Buat video
        </button>
      </div>
    </article>
  )
}
