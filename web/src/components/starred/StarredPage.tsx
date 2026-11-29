import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isVisual } from '../../lib/rows'
import { restoreStarred, setStarred, useStarred, type StarredEntry } from '../../lib/starred'
import { useTimeZone } from '../../lib/timezone'
import type { Message } from '../../lib/types'
import { Lightbox } from '../gallery/Lightbox'
import { useViewer } from '../gallery/useViewer'
import { Icon } from '../Icon'
import { MessageItem } from '../MessageItem'
import { useMessageMenu, type Notice } from '../useMessageMenu'

type Sort = 'starred' | 'newest' | 'oldest'
const SORTS: { value: Sort; label: string }[] = [
  { value: 'starred', label: 'Baru dibintangi' },
  { value: 'newest', label: 'Terbaru' },
  { value: 'oldest', label: 'Terlama' },
]

const NOTICE_MS = 5000

interface Props {
  me: string
  participants: string[]
  nameOf: (original: string) => string
  onClose: () => void
  onShowInChat: (seq: number, replace?: boolean) => void
}

const searchable = (m: Message) => `${m.body ?? ''} ${m.attachment?.filename ?? ''}`.toLowerCase()

/** Every starred message, as bubbles, with filters and a way back into the chat. */
export function StarredPage({ me, participants, nameOf, onClose, onShowInChat }: Props) {
  const { fmt } = useTimeZone()
  const starred = useStarred()
  const [query, setQuery] = useState('')
  const [sender, setSender] = useState<string | null>(null)
  const [sort, setSort] = useState<Sort>('starred')
  const [notice, setNotice] = useState<Notice | null>(null)
  const { open: viewing, setOpen: setViewing, show, close } = useViewer()
  const page = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)

  useEffect(() => {
    if (viewing != null) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, viewing])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(t)
  }, [notice])

  useEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(() => page.current?.style.setProperty('--bar-h', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = starred.filter((e) => (!sender || e.m.sender === sender) && (!q || searchable(e.m).includes(q)))
    if (sort === 'newest') return [...list].sort((a, b) => b.m.seq - a.m.seq)
    if (sort === 'oldest') return [...list].sort((a, b) => a.m.seq - b.m.seq)
    return list
  }, [starred, query, sender, sort])

  const visual = useMemo(() => shown.map((e) => e.m).filter(isVisual), [shown])
  const viewerIndex = viewing == null ? -1 : visual.findIndex((m) => m.seq === viewing)

  const showInChat = useCallback(
    (seq: number) => {
      const fromViewer = history.state?.viewer === true
      setViewing(null)
      onShowInChat(seq, fromViewer)
    },
    [setViewing, onShowInChat],
  )

  const unstar = (entry: StarredEntry) => {
    setStarred([entry.m], false)
    setNotice({ text: 'Bintang dihapus', action: { label: 'Urungkan', run: () => restoreStarred([entry]) } })
  }

  const menu = useMessageMenu({
    me,
    starred,
    notify: setNotice,
    extra: (m) => [{ icon: 'chat', label: 'Lihat di chat', run: () => showInChat(m.seq) }],
  })

  const who = (s: string | null) => (s === me ? 'Kamu' : s ? nameOf(s) : 'Seseorang')
  const filtering = query.trim() !== '' || sender != null

  return (
    <div className="stats-page starred" ref={page}>
      <header className="stats-page__bar starred__bar" ref={bar}>
        <div className="gallery__title">
          <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
            <Icon name="arrowLeft" size={22} />
          </button>
          <span className="chat-header__text">
            <strong>Pesan berbintang</strong>
            <small aria-live="polite">
              {starred.length === 0
                ? 'Tersimpan di perangkat ini'
                : filtering
                  ? `${shown.length.toLocaleString('id-ID')} dari ${starred.length.toLocaleString('id-ID')} pesan`
                  : `${starred.length.toLocaleString('id-ID')} pesan`}
            </small>
          </span>
        </div>

        {starred.length > 0 && (
          <div className="starred__tools">
            <label className="starred__search">
              <Icon name="search" size={16} />
              <input
                type="search"
                value={query}
                placeholder="Cari di pesan berbintang"
                aria-label="Cari di pesan berbintang"
                enterKeyHint="search"
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="starred__filters">
              <div className="starred__chips" role="group" aria-label="Pengirim">
                <button type="button" className="chip" aria-pressed={sender == null} onClick={() => setSender(null)}>
                  Semua
                </button>
                {participants.map((p) => (
                  <button key={p} type="button" className="chip" aria-pressed={sender === p} onClick={() => setSender(sender === p ? null : p)}>
                    {who(p)}
                  </button>
                ))}
              </div>
              <label className="starred__sort">
                <span className="sr-only">Urutkan menurut</span>
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  {SORTS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <Icon name="chevronDown" size={16} />
              </label>
            </div>
          </div>
        )}
      </header>

      <main className="starred__body">
        {starred.length === 0 ? (
          <div className="starred__empty">
            <span className="starred__empty-icon">
              <Icon name="star" size={30} />
            </span>
            <strong>Belum ada pesan berbintang</strong>
            <p>
              Tandai pesan yang ingin kamu simpan: <b>tekan lama</b> pesannya (atau <b>klik kanan</b> di komputer), lalu pilih <b>Bintangi</b>.
            </p>
            <small>Bintang hanya tersimpan di browser perangkat ini.</small>
          </div>
        ) : shown.length === 0 ? (
          <div className="starred__empty starred__empty--small">
            <strong>Tidak ada yang cocok</strong>
            <button
              type="button"
              className="starred__reset"
              onClick={() => {
                setQuery('')
                setSender(null)
              }}
            >
              Hapus filter
            </button>
          </div>
        ) : (
          <ul className="starred__list">
            {shown.map((e) => {
              const mine = e.m.sender === me
              const name = who(e.m.sender)
              return (
                <li key={e.m.seq} className="starred__item">
                  <div className="starred__head">
                    <span className={`starred__avatar${mine ? ' is-me' : ''}`} aria-hidden="true">
                      {[...name][0]?.toUpperCase()}
                    </span>
                    <span className="starred__who">
                      <strong>{name}</strong>
                      <small>
                        {fmt.dayLabel(e.m.sentAt)} · {fmt.time(e.m.sentAt)}
                      </small>
                    </span>
                    <button type="button" className="starred__unstar" aria-label="Hapus bintang" title="Hapus bintang" onClick={() => unstar(e)}>
                      <Icon name="star" size={20} />
                    </button>
                  </div>
                  <div className="starred__msg">
                    <MessageItem
                      m={e.m}
                      me={me}
                      nameOf={nameOf}
                      standalone
                      starred
                      onOpenMedia={show}
                      onMenu={menu.open}
                      menuOpen={menu.openSeq === e.m.seq}
                    />
                  </div>
                  <button type="button" className="starred__goto" onClick={() => showInChat(e.m.seq)}>
                    Lihat di chat
                    <Icon name="chevronRight" size={18} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </main>

      {menu.element}

      {viewerIndex >= 0 && (
        <Lightbox
          items={visual}
          index={viewerIndex}
          onIndex={(i) => setViewing(visual[i].seq)}
          onClose={close}
          onShowInChat={showInChat}
          me={me}
          nameOf={nameOf}
        />
      )}

      {notice && (
        <div className="toast toast--fixed" role="status">
          {notice.text}
          {notice.action && (
            <button
              type="button"
              className="toast__action"
              onClick={() => {
                notice.action!.run()
                setNotice(null)
              }}
            >
              {notice.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
