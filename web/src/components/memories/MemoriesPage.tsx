import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { nowIso } from '../../lib/format'
import { relativeDay } from '../../lib/relative'
import { offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Memory, Message } from '../../lib/types'
import { Lightbox } from '../gallery/Lightbox'
import { useViewer } from '../gallery/useViewer'
import { DatePicker } from '../DatePicker'
import { Icon } from '../Icon'
import { MemoryCard } from './MemoryCard'

interface Props {
  participants: string[]
  me: string
  nameOf: (original: string) => string
  firstAt: string | null
  onClose: () => void
  onShowInChat: (seq: number, replace?: boolean) => void
  onMakeVideo: (day: string) => void
}

const ddmm = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'long' })
const dayMonth = (key: string) => ddmm.format(new Date(`${key}T00:00:00Z`))

export function MemoriesPage({ participants, me, nameOf, firstAt, onClose, onShowInChat, onMakeVideo }: Props) {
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
  const [pickerOpen, setPickerOpen] = useState(false)
  const [daily, setDaily] = useState<{ offset: number; counts: Record<string, number> } | null>(null)

  const openPicker = () => {
    if (pickerOpen) return setPickerOpen(false)
    setPickerOpen(true)
    // Shade the calendar by activity; the stats endpoint caches per offset.
    if (daily?.offset !== offset) {
      api
        .stats(offset)
        .then((st) => setDaily({ offset, counts: st.daily }))
        .catch(() => {})
    }
  }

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

  const yearsLabel = (day: string) => relativeDay(day, today)

  const card = (m: Memory, title: string, badge?: string) => (
    <MemoryCard
      key={`${title}-${m.day}`}
      memory={m}
      title={title}
      badge={badge}
      participants={participants}
      me={me}
      nameOf={nameOf}
      onOpenMedia={(i) => {
        setViewerItems(m.media)
        viewer.show(i)
      }}
      onShowInChat={onShowInChat}
      onMakeVideo={() => onMakeVideo(m.day)}
    />
  )

  const isToday = date === today
  const firstKey = firstAt ? fmt.dayKey(firstAt) : null
  const count = onThisDay?.length ?? 0

  return (
    <div className="stats-page memories">
      <header className="stats-page__bar">
        <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="chat-header__text">
          <strong>Kenangan</strong>
          <small>Hari yang sama di tahun-tahun sebelumnya</small>
        </div>
      </header>

      <main className="stats">
        <section className="memories__hero">
          <span className="memories__kicker">{isToday ? 'Hari ini' : 'Tanggal pilihan'}</span>
          <h2 className="memories__date-title">{dayMonth(date)}</h2>
          <p className="memories__lead">
            {!onThisDay
              ? 'Mencari kenangan…'
              : count
                ? `${count} kenangan dari tahun-tahun sebelumnya`
                : 'Belum ada kenangan di tanggal ini'}
          </p>
          <div className="memories__hero-actions">
            <span className="memories__picker">
              <button type="button" className="memories__btn" onClick={openPicker} onPointerDown={(e) => pickerOpen && e.stopPropagation()} aria-expanded={pickerOpen}>
                <Icon name="calendar" size={16} />
                Pilih tanggal
              </button>
              {pickerOpen && firstKey && (
                <DatePicker
                  value={date}
                  min={firstKey}
                  max={today}
                  daily={daily?.offset === offset ? daily.counts : null}
                  onPick={(d) => {
                    setDate(d)
                    setPickerOpen(false)
                  }}
                  onLatest={() => {
                    setDate(today)
                    setPickerOpen(false)
                  }}
                  onClose={() => setPickerOpen(false)}
                />
              )}
            </span>
            {!isToday && (
              <button type="button" className="memories__btn memories__btn--ghost" onClick={() => setDate(today)}>
                Hari ini
              </button>
            )}
          </div>
        </section>

        {error && <p className="memories__empty">Gagal memuat: {error}</p>}
        {onThisDay?.length === 0 && (
          <div className="memories__none">
            <Icon name="calendar" size={22} />
            <span>
              Belum ada obrolan di tanggal {dayMonth(date)} pada tahun-tahun sebelumnya. Coba tanggal lain atau buka kenangan acak di bawah.
            </span>
          </div>
        )}
        {count > 0 && (
          <ol className="memories__timeline">
            {onThisDay!.map((m) => (
              <li key={m.day} className="memories__entry">
                <span className="memories__year" aria-hidden="true">
                  {m.day.slice(0, 4)}
                </span>
                {card(m, yearsLabel(m.day))}
              </li>
            ))}
          </ol>
        )}

        <section className="memories__section">
          <div className="memories__row">
            <h2>Kenangan acak</h2>
            {random && (
              <button type="button" className="memories__btn memories__btn--ghost" onClick={roll} disabled={rolling}>
                <Icon name="shuffle" size={16} />
                Acak lagi
              </button>
            )}
          </div>
          {random ? (
            card(random, yearsLabel(random.day))
          ) : (
            <button type="button" className="memories__dice" onClick={roll} disabled={rolling}>
              <span className="memories__dice-icon">
                <Icon name="shuffle" size={26} />
              </span>
              <span className="memories__dice-text">
                <strong>{rolling ? 'Mengocok…' : 'Buka satu hari acak'}</strong>
                <small>Hari mana saja dari {participants.length > 1 ? 'obrolan kalian' : 'obrolan ini'}, siapa tahu ketemu yang lucu.</small>
              </span>
            </button>
          )}
        </section>

        {firstDay && firstDay.count > 0 && (
          <section className="memories__section">
            <div className="memories__row">
              <h2>Awal mula</h2>
            </div>
            {card(firstDay, yearsLabel(firstDay.day), 'Hari pertama chat')}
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
