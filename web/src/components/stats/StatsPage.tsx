import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { choiceLabel, offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Message, PersonStats, Stats } from '../../lib/types'
import { Icon } from '../Icon'
import { day, duration, longDay, num, pct } from './format'
import { Heatmap } from './Heatmap'
import { MonthlyChart } from './MonthlyChart'
import { WordsCard } from './WordsCard'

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
  onOpenWords: (word?: string) => void
  onOpenMoments: () => void
  /** Another page sits on top; it handles Escape. */
  covered: boolean
}

export function StatsPage({ participants, me, nameOf, onClose, onOpenGallery, onOpenMemories, onOpenWrapped, onOpenWords, onOpenMoments, covered }: Props) {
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

          <div className="stats__shortcuts">
            <button type="button" className="shortcut shortcut--wrapped" onClick={onOpenWrapped}>
              <span className="shortcut__icon">
                <Icon name="sparkle" size={20} />
              </span>
              <span className="shortcut__text">
                <strong>Wrapped</strong>
                <small>Gambar estetik untuk story & feed</small>
              </span>
              <span className="shortcut__chev" aria-hidden="true">›</span>
            </button>
            <button type="button" className="shortcut" onClick={onOpenMemories}>
              <span className="shortcut__icon">
                <Icon name="calendar" size={20} />
              </span>
              <span className="shortcut__text">
                <strong>Kenangan</strong>
                <small>Hari ini di tahun-tahun lalu</small>
              </span>
              <span className="shortcut__chev" aria-hidden="true">›</span>
            </button>
            <button type="button" className="shortcut" onClick={onOpenMoments}>
              <span className="shortcut__icon shortcut__icon--moments">
                <Icon name="star" size={20} />
              </span>
              <span className="shortcut__text">
                <strong>Momen penting</strong>
                <small>Pesan pertama, “sayang” pertama, dan lainnya</small>
              </span>
              <span className="shortcut__chev" aria-hidden="true">›</span>
            </button>
          </div>

          <MediaCard s={stats} onOpen={onOpenGallery} />

          <Card title="Siapa yang paling banyak chat" sub={leader(stats.people, nameOf)}>
            <ShareBar people={orderBy(stats.people, participants)} total={stats.total} nameOf={nameOf} />
            <Versus people={orderBy(stats.people, participants)} me={me} nameOf={nameOf} />
          </Card>

          <WordsCard participants={participants} nameOf={nameOf} onOpenTracker={onOpenWords} />

          <Card title="Pesan per bulan">
            <MonthlyChart months={stats.months} people={participants} nameOf={nameOf} />
          </Card>

          <Card title="Kapan paling sering chat">
            <Heatmap data={stats.heatmap} zone={zone} />
          </Card>

          <div className="stats__pair">
            <Card title="Jenis pesan" sub={`${stats.types.length} jenis`}>
              <TypeBars types={stats.types} />
            </Card>

            {stats.topEmoji.length > 0 && (
              <Card title="Emoji favorit" sub={`${stats.topEmoji[0].key} dipakai ${num(stats.topEmoji[0].count)} kali`}>
                <EmojiPodium emoji={stats.topEmoji} />
              </Card>
            )}
          </div>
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

function Card({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <section className="stats-card">
      <header className="stats-card__head">
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </header>
      {children}
    </section>
  )
}

function leader(people: PersonStats[], nameOf: (n: string) => string) {
  const [a, b] = [...people].sort((x, y) => y.messages - x.messages)
  if (!b || !b.messages) return undefined
  const more = Math.round((a.messages / b.messages - 1) * 100)
  return more < 1 ? 'Seimbang banget' : `${nameOf(a.name)} kirim ${more}% lebih banyak pesan`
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
  const everyDay = s.activeDays === s.days
  return (
    <section className="stats-card stats-overview">
      <div className="hero">
        <span className="hero__kicker">Total pesan</span>
        <span className="hero__value">{num(s.total)}</span>
        <span className="hero__label">
          {day(s.firstDay)} – {day(s.lastDay)} · {num(s.days)} hari
        </span>
      </div>
      <div className="tiles">
        <Tile
          label="Hari chatting"
          value={num(s.activeDays)}
          sub={everyDay ? 'Setiap hari, tanpa absen' : `dari ${num(s.days)} hari (${pct(s.activeDays, s.days)}%)`}
        />
        <Tile label="Rata-rata" value={num(Math.round(s.total / s.activeDays))} sub="pesan per hari aktif" />
        <Tile
          label="Streak terpanjang"
          value={`${num(s.longestStreak.days)} hari`}
          sub={s.longestGap.days ? range(s.longestStreak) : 'Belum pernah putus sehari pun'}
        />
        <Tile label="Hari paling ramai" value={num(s.busiestDay.count)} sub={`pesan · ${longDay(s.busiestDay.day)}`} />
        {s.longestGap.days > 0 && <Tile label="Jeda terlama" value={`${num(s.longestGap.days)} hari`} sub={range(s.longestGap)} />}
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

type Metric = {
  label: string
  hint?: string
  value: (p: PersonStats) => number | null
  show?: (v: number) => string
  /** Lower wins (reply time). */
  lowerWins?: boolean
}

const metricGroups: { title: string; metrics: Metric[] }[] = [
  {
    title: 'Gaya ngetik',
    metrics: [
      { label: 'Total kata', value: (p) => p.words },
      {
        label: 'Kata per pesan',
        hint: 'Makin besar, makin panjang pesannya',
        value: (p) => (p.messages ? p.words / p.messages : null),
        show: (v) => v.toLocaleString('id-ID', { maximumFractionDigits: 1 }),
      },
      { label: 'Pesan dihapus', value: (p) => p.deleted },
    ],
  },
  {
    title: 'Respons',
    metrics: [
      { label: 'Memulai obrolan', hint: 'Pesan pertama setelah ≥ 6 jam sepi', value: (p) => p.starts },
      { label: 'Dibalas ≤ 5 menit', hint: 'Dari semua balasan', value: (p) => p.replyFastPct, show: (v) => `${v}%` },
      {
        label: 'Median waktu balas',
        hint: 'Ekspor hanya mencatat sampai menit',
        value: (p) => p.replyMedianSec,
        show: duration,
        lowerWins: true,
      },
    ],
  },
  {
    title: 'Media',
    metrics: [
      { label: 'Stiker', value: (p) => p.stickers },
      { label: 'Voice note', value: (p) => p.voice },
      { label: 'Foto & video', value: (p) => p.media },
    ],
  },
]

/** Per metric, one bar per person scaled to the larger value; the winner is bold. */
function Versus({ people, me, nameOf }: { people: PersonStats[]; me: string; nameOf: (n: string) => string }) {
  if (people.length < 2) return null
  return (
    <div className="versus">
      {metricGroups.map((g) => (
        <section key={g.title} className="versus__group">
          <h3 className="versus__group-title">{g.title}</h3>
          <div className="versus__metrics">
            {g.metrics.map((m) => {
              const values = people.map((p) => m.value(p))
              const known = values.filter((v): v is number => v != null)
              const max = Math.max(0, ...known)
              const best = known.length === people.length && new Set(known).size > 1 ? (m.lowerWins ? Math.min(...known) : max) : null
              const fmt = (v: number | null) => (v == null ? '–' : m.show ? m.show(v) : num(v))
              return (
                <div key={m.label} className="metric">
                  <div className="metric__head">
                    <span className="metric__label">{m.label}</span>
                    {m.hint && <span className="metric__hint">{m.hint}</span>}
                  </div>
                  {people.map((p, i) => {
                    const v = values[i]
                    return (
                      <div key={p.name} className={`metric__row${v != null && v === best ? ' is-best' : ''}`}>
                        <span className="metric__who" title={p.name === me ? `${nameOf(p.name)} (kamu)` : nameOf(p.name)}>
                          {nameOf(p.name)}
                        </span>
                        <span className="metric__track">
                          <span className={`metric__bar series-${i + 1}`} style={{ width: max && v ? `${(v / max) * 100}%` : '0%' }} />
                        </span>
                        <span className="metric__value">{fmt(v)}</span>
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

const TYPES_SHOWN = 5

function TypeBars({ types }: { types: Stats['types'] }) {
  const [all, setAll] = useState(false)
  const max = Math.max(...types.map((t) => t.count))
  const total = types.reduce((s, t) => s + t.count, 0)
  const shown = all ? types : types.slice(0, TYPES_SHOWN)
  return (
    <>
      <ul className="type-bars">
        {shown.map((t) => (
          <li key={t.key}>
            <span className="type-bars__label">{typeLabels[t.key] ?? t.key}</span>
            <span className="type-bars__value">
              {num(t.count)}
              <small>{t.count / total < 0.01 ? '<1' : pct(t.count, total)}%</small>
            </span>
            <span className="type-bars__track">
              <span className="type-bars__bar series-1" style={{ width: `${(t.count / max) * 100}%` }} />
            </span>
          </li>
        ))}
      </ul>
      {types.length > TYPES_SHOWN && (
        <button type="button" className="stats-more" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Tampilkan lebih sedikit' : `Lihat semua (${types.length})`}
        </button>
      )}
    </>
  )
}

/** Top three large, the rest as compact chips. */
function EmojiPodium({ emoji }: { emoji: Stats['topEmoji'] }) {
  const top = emoji.slice(0, 3)
  const rest = emoji.slice(3)
  return (
    <div className="emoji-podium">
      <ol className="emoji-podium__top">
        {top.map((e, i) => (
          <li key={e.key}>
            <span className="emoji-podium__rank">#{i + 1}</span>
            <span className="emoji-podium__glyph">{e.key}</span>
            <span className="emoji-podium__count">{num(e.count)}×</span>
          </li>
        ))}
      </ol>
      {rest.length > 0 && (
        <ol className="emoji-podium__rest" start={4}>
          {rest.map((e) => (
            <li key={e.key}>
              <span>{e.key}</span>
              {num(e.count)}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
