import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { nowIso } from '../../lib/format'
import { offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Milestone, MilestonesResult } from '../../lib/types'
import { Icon } from '../Icon'
import { MessageItem } from '../MessageItem'
import { day as shortDay, num } from '../stats/format'

interface Props {
  me: string
  nameOf: (original: string) => string
  onClose: () => void
  onShowInChat: (seq: number) => void
}

interface Text {
  emoji: string
  title: string
  sub?: string
  /** Gets the celebratory card style. */
  special?: boolean
}

function describe(m: Milestone, who: string): Text {
  const v = m.value ?? 0
  switch (m.kind) {
    case 'first_message':
      return { emoji: '👋', title: 'Pesan pertama', sub: `${who} yang memulai semuanya`, special: true }
    case 'first_reply':
      return { emoji: '💬', title: `Balasan pertama dari ${who}` }
    case 'first_photo':
      return { emoji: '📷', title: 'Foto pertama', sub: `Dikirim ${who}` }
    case 'first_voice':
      return { emoji: '🎙️', title: 'Voice note pertama', sub: `Suara ${who}` }
    case 'first_video':
      return { emoji: '🎬', title: 'Video pertama', sub: `Dikirim ${who}` }
    case 'first_sticker':
      return { emoji: '🧸', title: 'Stiker pertama', sub: `Dikirim ${who}` }
    case 'first_sayang':
      return { emoji: '🥰', title: '“Sayang” pertama', sub: `${who} yang duluan bilang`, special: true }
    case 'first_kangen':
      return { emoji: '🥺', title: '“Kangen” pertama', sub: `${who} yang duluan bilang` }
    case 'first_love':
      return { emoji: '❤️', title: '“Love you” pertama', sub: `${who} yang duluan bilang`, special: true }
    case 'count':
      return { emoji: '🎉', title: `Pesan ke-${num(v)}`, sub: `Dikirim ${who}` }
    case 'longest_message':
      return { emoji: '📜', title: 'Pesan terpanjang', sub: `${num(v)} karakter dari ${who}` }
    case 'busiest_day':
      return { emoji: '🔥', title: 'Hari paling ramai', sub: `${num(v)} pesan dalam sehari` }
    case 'longest_streak':
      return { emoji: '⚡', title: 'Streak terpanjang dimulai', sub: `${num(v)} hari berturut-turut ngobrol` }
    case 'comeback':
      return { emoji: '🤝', title: `Ngobrol lagi setelah ${num(v)} hari`, sub: 'Jeda terlama tanpa chat' }
    case 'anniversary':
      return { emoji: '🎂', title: `${v} tahun sejak pesan pertama`, sub: `Pesan pertama hari itu dari ${who}`, special: true }
  }
}

/** "2 tahun 8 bulan" between two "YYYY-MM-DD" days. */
function together(from: string, to: string): string {
  const [fy, fm, fd] = from.split('-').map(Number)
  const [ty, tm, td] = to.split('-').map(Number)
  let months = (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0)
  if (months < 1) {
    const days = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000)
    return `${days} hari`
  }
  const years = Math.floor(months / 12)
  months %= 12
  return [years && `${years} tahun`, months && `${months} bulan`].filter(Boolean).join(' ')
}

/** Calendar days from one "YYYY-MM-DD" to another, both included. */
const spanDays = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

/**
 * Marks bubble texts cut by the line clamp. The clamp also hides the spacer
 * that keeps the time off the last line, so those get room for it below.
 */
function useClampMarks(root: RefObject<HTMLElement | null>, deps: unknown) {
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const mark = (t: Element) => t.classList.toggle('is-clamped', t.scrollHeight > t.clientHeight + 1)
    const ro = new ResizeObserver((entries) => entries.forEach((e) => mark(e.target)))
    el.querySelectorAll('.moment__msg .text').forEach((t) => {
      mark(t)
      ro.observe(t)
    })
    return () => ro.disconnect()
  }, [root, deps])
}

/** The chat's notable moments as a timeline, grouped by year. */
export function MomentsPage({ me, nameOf, onClose, onShowInChat }: Props) {
  const { fmt, choice } = useTimeZone()
  const offset = offsetMinutes(choice)
  const [data, setData] = useState<MilestonesResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [today] = useState(nowIso)
  const body = useRef<HTMLElement>(null)
  useClampMarks(body, data)

  useEffect(() => {
    let live = true
    api
      .milestones(offset)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [offset])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const years = useMemo(() => {
    const out: { year: string; items: Milestone[] }[] = []
    for (const m of data?.milestones ?? []) {
      const year = fmt.dayKey(m.message.sentAt).slice(0, 4)
      if (out.at(-1)?.year !== year) out.push({ year, items: [] })
      out.at(-1)!.items.push(m)
    }
    return out
  }, [data, fmt])

  const who = (sender: string | null) => (sender === me ? 'Kamu' : sender ? nameOf(sender) : 'Seseorang')
  const stale = data != null && data.offsetMinutes !== offset

  return (
    <div className="stats-page moments">
      <header className="stats-page__bar moments__bar">
        <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="chat-header__text">
          <strong>Momen penting</strong>
          <small>{data ? `${data.milestones.length} momen dari ${num(data.total)} pesan` : 'Mencari momen…'}</small>
        </div>
      </header>

      {error && !data && <div className="chat-status">Gagal memuat momen: {error}</div>}
      {!error && !data && <div className="chat-status">Menelusuri seluruh chat…</div>}

      {data && data.total > 0 && (
        <main ref={body} className={`moments__body${stale ? ' is-stale' : ''}`}>
          <section className="moments__hero">
            <span className="moments__hero-kicker">Sudah ngobrol selama</span>
            <strong className="moments__hero-value">{together(data.firstDay, fmt.dayKey(today))}</strong>
            <span className="moments__hero-sub">
              sejak {shortDay(data.firstDay)} · {num(data.total)} pesan
            </span>
            {data.neverMissed && (
              <span className="moments__streak">
                🔥 Tidak pernah absen sehari pun · {num(spanDays(data.firstDay, data.lastDay))} hari berturut-turut
              </span>
            )}
          </section>

          {years.map((y) => (
            <section key={y.year} className="moments__year">
              <h2 className="moments__year-head">{y.year}</h2>
              <ol className="moments__list">
                {y.items.map((m) => {
                  const t = describe(m, who(m.message.sender))
                  return (
                    <li key={`${m.kind}-${m.value ?? 0}-${m.message.seq}`} className={`moment${t.special ? ' moment--special' : ''}`}>
                      <span className="moment__dot" aria-hidden="true">
                        {t.emoji}
                      </span>
                      <article className="moment__card">
                        <header className="moment__head">
                          <time dateTime={m.message.sentAt}>
                            {fmt.dayLabel(m.message.sentAt)} · {fmt.time(m.message.sentAt)}
                          </time>
                          <h3>{t.title}</h3>
                          {t.sub && <p>{t.sub}</p>}
                        </header>
                        <div className="moment__msg">
                          <MessageItem
                            m={m.message}
                            me={me}
                            nameOf={nameOf}
                            standalone
                            onOpenMedia={() => onShowInChat(m.message.seq)}
                          />
                        </div>
                        <button type="button" className="moment__goto" onClick={() => onShowInChat(m.message.seq)}>
                          Lihat di chat
                          <Icon name="chevronRight" size={18} />
                        </button>
                      </article>
                    </li>
                  )
                })}
              </ol>
            </section>
          ))}
          <p className="moments__end">Momen ditemukan otomatis dari isi chat · dihitung dalam zona waktu pilihanmu</p>
        </main>
      )}
    </div>
  )
}
