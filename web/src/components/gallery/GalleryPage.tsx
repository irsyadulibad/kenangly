import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { clock, formatBytes } from '../../lib/format'
import { useTimeZone } from '../../lib/timezone'
import type { Message, StickerUse } from '../../lib/types'
import { Icon } from '../Icon'
import { month, num } from '../stats/format'
import { VoicePlayer } from '../VoicePlayer'
import { Lightbox } from './Lightbox'
import { Sentinel } from './Sentinel'
import { usePaged } from './usePaged'
import { useViewer } from './useViewer'

const TABS = [
  { key: 'visual', label: 'Foto & video', short: 'Foto', icon: 'image' },
  { key: 'stickers', label: 'Stiker', short: 'Stiker', icon: 'sticker' },
  { key: 'voice', label: 'Voice note', short: 'Suara', icon: 'mic' },
  { key: 'document', label: 'Dokumen', short: 'Dokumen', icon: 'file' },
] as const
type Tab = (typeof TABS)[number]['key']

const tabFromUrl = (): Tab => {
  const t = new URLSearchParams(location.search).get('tab')
  return TABS.find((x) => x.key === t)?.key ?? 'visual'
}

interface Props {
  me: string
  nameOf: (original: string) => string
  onClose: () => void
  onShowInChat: (seq: number, replace?: boolean) => void
}

export function GalleryPage({ me, nameOf, onClose, onShowInChat }: Props) {
  const [tab, setTab] = useState<Tab>(tabFromUrl)
  // While the viewer is open its own Escape/back handling wins.
  const [viewing, setViewing] = useState(false)

  const changeTab = (t: Tab) => {
    const url = new URL(location.href)
    url.searchParams.set('tab', t)
    history.replaceState(history.state, '', url)
    setTab(t)
  }

  useEffect(() => {
    if (viewing) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, viewing])

  // Summary line under the title, set by the active tab ("1.572 foto & video").
  const [summary, setSummary] = useState<ReactNode>('Memuat…')
  const page = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)

  // Month headings stick right under the header, whose height depends on wrapping.
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(() => page.current?.style.setProperty('--bar-h', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const who = (sender: string | null) => (sender === me ? 'Kamu' : sender ? nameOf(sender) : '')
  const props = { who, onShowInChat, onSummary: setSummary }

  return (
    <div className="stats-page gallery" ref={page}>
      <header className="stats-page__bar gallery__bar" ref={bar}>
        <div className="gallery__title">
          <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
            <Icon name="arrowLeft" size={22} />
          </button>
          <span className="chat-header__text">
            <strong>Media</strong>
            <small aria-live="polite">{summary}</small>
          </span>
        </div>
        <div className="gallery__tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              className={`gallery__tab${tab === t.key ? ' is-active' : ''}`}
              aria-selected={tab === t.key}
              onClick={() => {
                if (tab === t.key) return page.current?.scrollTo({ top: 0, behavior: 'smooth' })
                setSummary('Memuat…')
                changeTab(t.key)
                page.current?.scrollTo({ top: 0 })
              }}
            >
              <Icon name={t.icon} size={18} />
              <span className="gallery__tab-long">{t.label}</span>
              <span className="gallery__tab-short">{t.short}</span>
            </button>
          ))}
        </div>
      </header>

      <main className="gallery__body">
        {tab === 'visual' && <VisualGrid {...props} me={me} nameOf={nameOf} onViewing={setViewing} />}
        {tab === 'stickers' && <StickerGrid {...props} />}
        {tab === 'voice' && <VoiceList {...props} />}
        {tab === 'document' && <DocumentList {...props} />}
      </main>
    </div>
  )
}

interface ListProps {
  who: (sender: string | null) => string
  onShowInChat: (seq: number, replace?: boolean) => void
  onSummary: (text: ReactNode) => void
}

/** Reports the tab's count to the header; shows errors and empty states inline. */
function Status({
  total,
  noun,
  error,
  icon,
  onSummary,
}: {
  total: number | null
  noun: string
  error: string | null
  icon: 'image' | 'mic' | 'file' | 'sticker'
  onSummary: (t: ReactNode) => void
}) {
  useEffect(() => {
    onSummary(error ? 'Gagal memuat' : total == null ? 'Memuat…' : `${num(total)} ${noun}`)
  }, [total, noun, error, onSummary])
  if (error) return <p className="gallery__status">Gagal memuat: {error}</p>
  if (total !== 0) return null
  return (
    <div className="gallery__empty">
      <span>
        <Icon name={icon} size={26} />
      </span>
      <strong>Belum ada {noun}</strong>
    </div>
  )
}

/** count is null while the month may continue on a page not loaded yet. */
function MonthHead({ month: key, count, noun }: { month: string; count: number | null; noun: string }) {
  return (
    <h3 className="gallery__month">
      <span>{month(key)}</span>
      {count != null && (
        <small>
          {num(count)} {noun}
        </small>
      )}
    </h3>
  )
}

/** Splits newest-first items into month sections in the viewer's timezone. */
function useByMonth(items: Message[]) {
  const { fmt } = useTimeZone()
  const groups: { month: string; items: { m: Message; i: number }[] }[] = []
  items.forEach((m, i) => {
    const key = fmt.dayKey(m.sentAt).slice(0, 7)
    if (groups.at(-1)?.month !== key) groups.push({ month: key, items: [] })
    groups.at(-1)!.items.push({ m, i })
  })
  return groups
}

function VisualGrid({
  onShowInChat,
  onSummary,
  me,
  nameOf,
  onViewing,
}: ListProps & { me: string; nameOf: (n: string) => string; onViewing: (v: boolean) => void }) {
  const { items, total, hasMore, loading, error, loadMore } = usePaged('visual')
  const { open, setOpen, show, close } = useViewer()
  const { fmt } = useTimeZone()
  const groups = useByMonth(items)
  useEffect(() => onViewing(open != null), [open, onViewing])

  const showInChat = (seq: number) => {
    setOpen(null)
    // The viewer's history entry becomes the chat's, so back lands on the gallery.
    onShowInChat(seq, history.state?.viewer === true)
  }

  return (
    <>
      <Status total={total} noun="foto & video" error={error} icon="image" onSummary={onSummary} />
      {groups.map((g, gi) => (
        <section key={g.month} className="gallery__section">
          <MonthHead month={g.month} count={hasMore && gi === groups.length - 1 ? null : g.items.length} noun="item" />
          <div className="media-grid">
            {g.items.map(({ m, i }) => (
              <Tile key={m.seq} m={m} label={fmt.dayLabel(m.sentAt)} onClick={() => show(i)} />
            ))}
          </div>
        </section>
      ))}
      {hasMore && <Sentinel onVisible={loadMore} label={loading ? 'Memuat…' : ''} />}
      {!hasMore && items.length > 0 && <p className="gallery__end">Sampai di awal percakapan</p>}
      {open != null && (
        <Lightbox
          items={items}
          index={open}
          onIndex={setOpen}
          onClose={close}
          onShowInChat={showInChat}
          onNeedMore={loadMore}
          hasMore={hasMore}
          me={me}
          nameOf={nameOf}
        />
      )}
    </>
  )
}

/** Image that fades in once decoded instead of popping in. */
function FadeImg({ src, alt = '' }: { src: string; alt?: string }) {
  const [loaded, setLoaded] = useState(false)
  return (
    <img
      ref={(el) => {
        // Cached images can finish before React attaches onLoad.
        if (el?.complete && el.naturalWidth && !loaded) setLoaded(true)
      }}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={loaded ? 'is-loaded' : ''}
      onLoad={() => setLoaded(true)}
    />
  )
}

function Tile({ m, label, onClick }: { m: Message; label: string; onClick: () => void }) {
  const a = m.attachment
  const src = a?.available ? api.mediaUrl(a.id) : null
  const video = m.type === 'video'
  return (
    <button type="button" className="media-tile" onClick={onClick} aria-label={`${video ? 'Video' : 'Foto'} · ${label}`} title={label}>
      {!src ? (
        <span className="media-tile__missing">
          <Icon name={video ? 'video' : 'image'} size={22} />
          <small>Tidak ada</small>
        </span>
      ) : video ? (
        // #t= makes browsers paint a frame instead of a black box.
        <video src={`${src}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
      ) : (
        <FadeImg src={src} />
      )}
      {video && (
        <span className="media-tile__badge">
          <Icon name="play" size={12} />
          {a?.duration ? clock(a.duration) : null}
        </span>
      )}
    </button>
  )
}

function StickerGrid({ who, onShowInChat, onSummary }: ListProps) {
  const [stickers, setStickers] = useState<StickerUse[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .stickers()
      .then(setStickers)
      .catch((e: Error) => setError(e.message))
  }, [])

  const sent = stickers?.reduce((s, x) => s + x.count, 0) ?? 0
  useEffect(() => {
    onSummary(error ? 'Gagal memuat' : stickers ? `${num(stickers.length)} stiker · dikirim ${num(sent)} kali` : 'Memuat…')
  }, [stickers, sent, error, onSummary])
  return (
    <>
      {error && <p className="gallery__status">Gagal memuat: {error}</p>}
      {stickers && stickers.length > 0 && <p className="gallery__hint">Paling sering dipakai dulu · ketuk untuk membuka di chat</p>}
      <div className="sticker-grid">
        {stickers?.map((s) => {
          const img = s.attachment.available && s.attachment.mimeType?.startsWith('image/')
          return (
            <button
              key={s.attachment.id}
              type="button"
              className="sticker-tile"
              onClick={() => onShowInChat(s.lastSeq)}
              title={`Terakhir dikirim ${who(s.sender)} · buka di chat`}
            >
              {img ? (
                <img src={api.mediaUrl(s.attachment.id)} alt="Stiker" loading="lazy" decoding="async" />
              ) : (
                <span className="sticker-tile__missing">
                  <Icon name="sticker" size={28} />
                  <small>{s.attachment.available ? 'Animasi' : 'Tidak ada'}</small>
                </span>
              )}
              <span className="sticker-tile__count">×{num(s.count)}</span>
            </button>
          )
        })}
      </div>
    </>
  )
}

function VoiceList({ who, onShowInChat, onSummary }: ListProps) {
  const { items, total, hasMore, loading, error, loadMore } = usePaged('voice')
  const { fmt } = useTimeZone()
  const groups = useByMonth(items)
  return (
    <>
      <Status total={total} noun="voice note & audio" error={error} icon="mic" onSummary={onSummary} />
      {groups.map((g, gi) => (
        <section key={g.month} className="gallery__section">
          <MonthHead month={g.month} count={hasMore && gi === groups.length - 1 ? null : g.items.length} noun="pesan suara" />
          <ul className="file-list">
            {g.items.map(({ m }) => (
              <li key={m.seq} className="file-row">
                <span className="file-row__icon">
                  <Icon name="mic" size={20} />
                </span>
                <div className="file-row__main">
                  <span className="file-row__meta">
                    <strong>{who(m.sender)}</strong> · {fmt.listDate(m.sentAt)} {fmt.time(m.sentAt)}
                  </span>
                  {m.attachment?.available ? (
                    <VoicePlayer src={api.mediaUrl(m.attachment.id)} duration={m.attachment.duration} />
                  ) : (
                    <small className="file-row__missing">File tidak ditemukan</small>
                  )}
                </div>
                <ChatLink seq={m.seq} onShowInChat={onShowInChat} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {hasMore && <Sentinel onVisible={loadMore} label={loading ? 'Memuat…' : ''} />}
    </>
  )
}

function DocumentList({ who, onShowInChat, onSummary }: ListProps) {
  const { items, total, hasMore, loading, error, loadMore } = usePaged('document')
  const { fmt } = useTimeZone()
  return (
    <>
      <Status total={total} noun="dokumen & kontak" error={error} icon="file" onSummary={onSummary} />
      <ul className="file-list file-list--docs">
        {items.map((m) => {
          const a = m.attachment
          const contact = m.type === 'contact'
          const name = a ? (contact ? a.filename.replace(/\.vcf$/i, '') : a.filename) : 'Dokumen'
          const detail = [contact ? 'Kontak' : extOf(a?.filename, a?.mimeType), formatBytes(a?.size ?? null)]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={m.seq} className="file-row">
              <span className={`file-row__icon file-row__icon--doc${contact ? ' is-contact' : ''}`}>
                {contact ? <Icon name="user" size={20} /> : <b>{extOf(a?.filename, a?.mimeType).slice(0, 4) || 'FILE'}</b>}
              </span>
              <div className="file-row__main">
                {a?.available ? (
                  <a className="file-row__name" href={api.mediaUrl(a.id)} target="_blank" rel="noreferrer">
                    {name}
                  </a>
                ) : (
                  <span className="file-row__name">{name}</span>
                )}
                <span className="file-row__meta">
                  {detail && (
                    <>
                      {detail}
                      <br />
                    </>
                  )}
                  <strong>{who(m.sender)}</strong> · {fmt.listDate(m.sentAt)}
                </span>
              </div>
              <ChatLink seq={m.seq} onShowInChat={onShowInChat} />
            </li>
          )
        })}
      </ul>
      {hasMore && <Sentinel onVisible={loadMore} label={loading ? 'Memuat…' : ''} />}
    </>
  )
}

function ChatLink({ seq, onShowInChat }: { seq: number; onShowInChat: (seq: number) => void }) {
  return (
    <button type="button" className="icon-button file-row__chat" aria-label="Lihat di chat" title="Lihat di chat" onClick={() => onShowInChat(seq)}>
      <Icon name="chat" size={20} />
    </button>
  )
}

/** "PDF", "DOCX", … from the filename, or the MIME subtype for extensionless files. */
function extOf(filename?: string, mime?: string | null): string {
  const ext = filename?.match(/\.([a-z0-9]{1,5})$/i)?.[1]
  if (ext) return ext.toUpperCase()
  if (mime === 'application/pdf') return 'PDF'
  return mime?.split('/')[1]?.toUpperCase() ?? ''
}
