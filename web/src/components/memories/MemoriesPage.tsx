import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { nowIso } from '../../lib/format'
import { offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Memory, Message } from '../../lib/types'
import { Lightbox } from '../gallery/Lightbox'
import { useViewer } from '../gallery/useViewer'
import { Icon } from '../Icon'
import { MemoryCard } from './MemoryCard'

interface Props {
  participants: string[]
  me: string
  nameOf: (original: string) => string
  firstAt: string | null
  onClose: () => void
  onShowInChat: (seq: number, replace?: boolean) => void
}

const ddmm = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'long' })
const dayMonth = (key: string) => ddmm.format(new Date(`${key}T00:00:00Z`))

export function MemoriesPage({ participants, me, nameOf, firstAt, onClose, onShowInChat }: Props) {
  const { choice, fmt } = useTimeZone()
  const offset = offsetMinutes(choice)
  const [now] = useState(nowIso)
  const today = fmt.dayKey(now)
  const thisYear = Number(today.slice(0, 4))

  // The calendar date whose earlier years are shown; defaults to today.
  const [date, setDate] = useState(today)
  const [onThisDay, setOnThisDay] = useState<Memory[] | null>(null)
  const [random, setRandom] = useState<Memory | null>(null)
  const [rolling, setRolling] = useState(false)
  const [firstDay, setFirstDay] = useState<Memory | null>(null)
  const [error, setError] = useState<string | null>(null)
  const viewer = useViewer()
  const [viewerItems, setViewerItems] = useState<Message[]>([])

  useEffect(() => {
    let live = true
    // A picked date shows that day-of-year in every year up to this one.
    const query = date === today ? date : `${thisYear + 1}${date.slice(4)}`
    api
      .memories(query, offset)
      .then((m) => live && setOnThisDay(m.filter((x) => x.day !== today)))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [date, today, thisYear, offset])

  useEffect(() => {
    if (!firstAt) return
    api
      .memoryDay(fmt.dayKey(firstAt), offset)
      .then(setFirstDay)
      .catch(() => setFirstDay(null))
  }, [firstAt, fmt, offset])

  useEffect(() => {
    if (viewer.open != null) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, viewer.open])

  const roll = () => {
    setRolling(true)
    api
      .memoryDay(null, offset)
      .then(setRandom)
      .catch((e: Error) => setError(e.message))
      .finally(() => setRolling(false))
  }

  /** "2 tahun lalu", "9 bulan lalu", "5 hari lalu" relative to today. */
  const yearsLabel = (day: string) => {
    const [y, m, d] = day.split('-').map(Number)
    const [ty, tm, td] = today.split('-').map(Number)
    const months = (ty - y) * 12 + (tm - m) - (td < d ? 1 : 0)
    if (months >= 12) return `${Math.floor(months / 12)} tahun lalu`
    if (months >= 1) return `${months} bulan lalu`
    const days = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86_400_000)
    return days === 0 ? 'Hari ini' : `${days} hari lalu`
  }

  const card = (m: Memory, title: string) => (
    <MemoryCard
      key={`${title}-${m.day}`}
      memory={m}
      title={title}
      participants={participants}
      me={me}
      nameOf={nameOf}
      onOpenMedia={(i) => {
        setViewerItems(m.media)
        viewer.show(i)
      }}
      onShowInChat={onShowInChat}
    />
  )

  const isToday = date === today
  return (
    <div className="stats-page memories">
      <header className="stats-page__bar">
        <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="chat-header__text">
          <strong>Kenangan</strong>
          <small>{isToday ? `Hari ini, ${dayMonth(today)}` : dayMonth(date)} di tahun-tahun sebelumnya</small>
        </div>
      </header>

      <main className="stats">
        <section className="memories__section">
          <div className="memories__row">
            <h2>{isToday ? 'Hari ini dulu' : `${dayMonth(date)} dulu`}</h2>
            <label className="memories__date">
              <span>Tanggal lain</span>
              <input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} />
            </label>
          </div>
          {error && <p className="memories__empty">Gagal memuat: {error}</p>}
          {!onThisDay && !error && <p className="memories__empty">Memuat…</p>}
          {onThisDay?.length === 0 && (
            <p className="memories__empty">
              Belum ada kenangan di tanggal {dayMonth(date)}. Coba tanggal lain atau kenangan acak di bawah.
            </p>
          )}
          {onThisDay?.map((m) => card(m, yearsLabel(m.day)))}
          {!isToday && (
            <button type="button" className="memories__reset" onClick={() => setDate(today)}>
              Kembali ke hari ini
            </button>
          )}
        </section>

        <section className="memories__section">
          <div className="memories__row">
            <h2>Kenangan acak</h2>
            <button type="button" className="memories__roll" onClick={roll} disabled={rolling}>
              <Icon name="shuffle" size={16} />
              {random ? 'Acak lagi' : 'Acak'}
            </button>
          </div>
          {random ? (
            card(random, yearsLabel(random.day))
          ) : (
            <p className="memories__empty">Ketuk “Acak” untuk membuka satu hari random dari {participants.length > 1 ? 'obrolan kalian' : 'obrolan ini'}.</p>
          )}
        </section>

        {firstDay && firstDay.count > 0 && (
          <section className="memories__section">
            <div className="memories__row">
              <h2>Awal mula</h2>
            </div>
            {card(firstDay, 'Hari pertama chat')}
          </section>
        )}
      </main>

      {viewer.open != null && viewerItems[viewer.open] && (
        <Lightbox
          items={viewerItems}
          index={viewer.open}
          onIndex={viewer.setOpen}
          onClose={viewer.close}
          // The viewer's history entry becomes the chat's, so back lands here.
          onShowInChat={(seq) => onShowInChat(seq, history.state?.viewer === true)}
          me={me}
          nameOf={nameOf}
        />
      )}
    </div>
  )
}
