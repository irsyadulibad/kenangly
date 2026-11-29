import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { choiceLabel, offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Message, PersonStats, Stats } from '../../lib/types'
import { Icon } from '../Icon'
import { day, duration, longDay, num, pct } from './format'
import { Heatmap } from './Heatmap'
import { MonthlyChart } from './MonthlyChart'

const typeLabels: Record<string, string> = {
  text: 'Teks',
  sticker: 'Stiker',
  unknown: 'Pesan kosong',
  media_omitted: 'Media dilewati',
  image: 'Foto',
  voice: 'Voice note',
  deleted: 'Dihapus',
  video: 'Video',
  video_note: 'Video bulat',
  document: 'Dokumen',
  location: 'Lokasi',
  audio: 'Audio',
  contact: 'Kontak',
}

interface Props {
  /** Senders in fixed order: index 0 → series 1. */
  participants: string[]
  me: string
  nameOf: (original: string) => string
  onClose: () => void
  onOpenGallery: () => void
  onOpenMemories: () => void
  onOpenWrapped: () => void
  /** Another page sits on top; it handles Escape. */
  covered: boolean
}

export function StatsPage({ participants, me, nameOf, onClose, onOpenGallery, onOpenMemories, onOpenWrapped, covered }: Props) {
  const { choice } = useTimeZone()
  const offset = offsetMinutes(choice)
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api
      .stats(offset)
      .then((s) => live && (setStats(s), setError(null)))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [offset])

  useEffect(() => {
    if (covered) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, covered])

  // "WIB", "WITA", … ; the device choice reads "Perangkat (WIB)" → "WIB".
  const label = choiceLabel(choice)
  const zone = choice === 'device' ? (label.match(/\((.*)\)/)?.[1] ?? label) : label.split(' ')[0]
  // Refetching for another timezone keeps the old render, dimmed.
  const stale = stats != null && stats.offsetMinutes !== offset

  return (
    <div className="stats-page">
      <header className="stats-page__bar">
        <button type="button" className="icon-button" aria-label="Kembali ke chat" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="chat-header__text">
          <strong>Statistik</strong>
          <small>
            Dihitung dalam {zone}
            {choice === 'device' && ' · zona perangkat'}
          </small>
        </div>
      </header>

      {error && !stats && <div className="chat-status">Gagal memuat statistik: {error}</div>}
      {!error && !stats && <div className="chat-status">Menghitung statistik…</div>}
      {stats && stats.total > 0 && (
        <main className={`stats${stale ? ' is-stale' : ''}`}>
          <Overview s={stats} />

          <button type="button" className="stats-card wrapped-cta" onClick={onOpenWrapped}>
            <span className="wrapped-cta__text">
              <strong>Wrapped</strong>
              <small>Jadikan statistik ini gambar estetik untuk story & feed</small>
            </span>
            <span className="wrapped-cta__btn">
              <Icon name="share" size={16} />
              Buat
            </span>
          </button>

          <MediaCard s={stats} onOpen={onOpenGallery} />

          <button type="button" className="stats-card media-card" onClick={onOpenMemories}>
            <span className="media-card__head">
              <span className="media-card__title">Kenangan</span>
              <span className="media-card__more">Buka ›</span>
            </span>
            <span className="media-card__counts">Hari ini di tahun-tahun lalu, kenangan acak, dan hari pertama chat</span>
          </button>

          <Card title="Siapa yang paling banyak chat">
            <ShareBar people={orderBy(stats.people, participants)} total={stats.total} nameOf={nameOf} />
            <PeopleTable people={orderBy(stats.people, participants)} me={me} nameOf={nameOf} />
          </Card>

          <Card title="Pesan per bulan">
            <MonthlyChart months={stats.months} people={participants} nameOf={nameOf} />
          </Card>

          <Card title="Kapan paling sering chat">
            <Heatmap data={stats.heatmap} zone={zone} />
          </Card>

          <Card title="Jenis pesan">
            <TypeBars types={stats.types} />
          </Card>

          {stats.topEmoji.length > 0 && (
            <Card title="Emoji favorit">
              <ol className="emoji-list">
                {stats.topEmoji.map((e, i) => (
                  <li key={e.key} title={`#${i + 1}`}>
                    <span className="emoji-list__glyph">{e.key}</span>
                    <span className="emoji-list__count">{num(e.count)}</span>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </main>
      )}
    </div>
  )
}

/** WhatsApp-style "Media, links and docs" row: counts plus the latest photos. */
function MediaCard({ s, onOpen }: { s: Stats; onOpen: () => void }) {
  const [recent, setRecent] = useState<Message[]>([])
  useEffect(() => {
    api
      .gallery('visual')
      .then((p) => setRecent(p.messages.filter((m) => m.attachment?.available).slice(0, 8)))
      .catch(() => setRecent([]))
  }, [])

  const count = (...types: string[]) => s.types.filter((t) => types.includes(t.key)).reduce((n, t) => n + t.count, 0)
  const parts = [
    [count('image', 'video'), 'foto & video'],
    [count('sticker'), 'stiker'],
    [count('voice', 'audio'), 'voice note'],
    [count('document', 'contact'), 'dokumen'],
  ] as const

  return (
    <button type="button" className="stats-card media-card" onClick={onOpen}>
      <span className="media-card__head">
        <span className="media-card__title">Media, stiker & dokumen</span>
        <span className="media-card__more">Lihat semua ›</span>
      </span>
      <span className="media-card__counts">
        {parts
          .filter(([n]) => n > 0)
          .map(([n, label]) => `${num(n)} ${label}`)
          .join(' · ')}
      </span>
      {recent.length > 0 && (
        <span className="media-card__strip">
          {recent.map((m) =>
            m.type === 'video' ? (
              <video key={m.seq} src={`${api.mediaUrl(m.attachment!.id)}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
            ) : (
              <img key={m.seq} src={api.mediaUrl(m.attachment!.id)} alt="" loading="lazy" decoding="async" />
            ),
          )}
        </span>
      )}
    </button>
  )
}

/** Keeps series colors tied to people, not to their rank in this response. */
function orderBy(people: PersonStats[], order: string[]): PersonStats[] {
  return order.map((n) => people.find((p) => p.name === n)).filter((p): p is PersonStats => !!p)
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="stats-card">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="tile">
      <span className="tile__label">{label}</span>
      <span className="tile__value">{value}</span>
      {sub && <span className="tile__sub">{sub}</span>}
    </div>
  )
}

function Overview({ s }: { s: Stats }) {
  const range = (r: { from: string; to: string }) => `${day(r.from)} – ${day(r.to)}`
  return (
    <section className="stats-card stats-overview">
      <div className="hero">
        <span className="hero__value">{num(s.total)}</span>
        <span className="hero__label">
          pesan sejak {day(s.firstDay)} sampai {day(s.lastDay)}
        </span>
      </div>
      <div className="tiles">
        <Tile
          label="Hari chatting"
          value={num(s.activeDays)}
          sub={s.activeDays === s.days ? 'Setiap hari, tanpa absen' : `dari ${num(s.days)} hari (${pct(s.activeDays, s.days)}%)`}
        />
        <Tile label="Rata-rata per hari" value={num(Math.round(s.total / s.activeDays))} sub="pesan di hari aktif" />
        <Tile label="Streak terpanjang" value={`${num(s.longestStreak.days)} hari`} sub={range(s.longestStreak)} />
        <Tile
          label="Jeda terlama"
          value={`${num(s.longestGap.days)} hari`}
          sub={s.longestGap.days ? range(s.longestGap) : 'Belum pernah sehari pun tanpa chat'}
        />
        <Tile label="Hari paling ramai" value={`${num(s.busiestDay.count)} pesan`} sub={longDay(s.busiestDay.day)} />
      </div>
    </section>
  )
}

function ShareBar({ people, total, nameOf }: { people: PersonStats[]; total: number; nameOf: (n: string) => string }) {
  const senders = people.reduce((sum, p) => sum + p.messages, 0) || total
  return (
    <div className="viz">
      <div className="share-bar" role="img" aria-label={people.map((p) => `${nameOf(p.name)} ${pct(p.messages, senders)}%`).join(', ')}>
        {people.map((p, i) => (
          <span key={p.name} className={`series-${i + 1}`} style={{ flexGrow: p.messages }} />
        ))}
      </div>
      <ul className="share-labels">
        {people.map((p, i) => (
          <li key={p.name}>
            <i className={`key series-${i + 1}`} />
            <span>{nameOf(p.name)}</span>
            <strong>{pct(p.messages, senders)}%</strong>
            <small>{num(p.messages)} pesan</small>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PeopleTable({ people, me, nameOf }: { people: PersonStats[]; me: string; nameOf: (n: string) => string }) {
  const rows: [string, (p: PersonStats) => string, string?][] = [
    ['Kata', (p) => num(p.words)],
    ['Kata per pesan', (p) => (p.messages ? (p.words / p.messages).toLocaleString('id-ID', { maximumFractionDigits: 1 }) : '–')],
    ['Stiker', (p) => num(p.stickers)],
    ['Voice note', (p) => num(p.voice)],
    ['Foto & video', (p) => num(p.media)],
    ['Pesan dihapus', (p) => num(p.deleted)],
    ['Memulai obrolan', (p) => num(p.starts), 'Pesan pertama setelah minimal 6 jam tanpa chat'],
    [
      'Median waktu balas',
      (p) => (p.replyMedianSec == null ? '–' : duration(p.replyMedianSec)),
      'Ekspor WhatsApp hanya mencatat sampai menit',
    ],
    ['Dibalas ≤ 5 menit', (p) => (p.replyFastPct == null ? '–' : `${p.replyFastPct}%`)],
  ]
  return (
    <table className="people-table">
      <thead>
        <tr>
          <th />
          {people.map((p, i) => (
            <th key={p.name}>
              <i className={`key series-${i + 1}`} />
              {nameOf(p.name)}
              {p.name === me && <small> (kamu)</small>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, value, hint]) => (
          <tr key={label}>
            <th scope="row" title={hint}>
              {label}
              {hint && <small className="people-table__hint">{hint}</small>}
            </th>
            {people.map((p) => (
              <td key={p.name}>{value(p)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function TypeBars({ types }: { types: Stats['types'] }) {
  const max = Math.max(...types.map((t) => t.count))
  const total = types.reduce((s, t) => s + t.count, 0)
  return (
    <ul className="type-bars">
      {types.map((t) => (
        <li key={t.key}>
          <span className="type-bars__label">{typeLabels[t.key] ?? t.key}</span>
          <span className="type-bars__track">
            <span className="type-bars__bar series-1" style={{ width: `calc((100% - var(--value-room)) * ${t.count / max})` }} />
            <span className="type-bars__value">
              {num(t.count)}
              <small> · {t.count / total < 0.01 ? '<1' : pct(t.count, total)}%</small>
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}
