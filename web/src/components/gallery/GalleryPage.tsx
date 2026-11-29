import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { formatBytes } from '../../lib/format'
import { useTimeZone } from '../../lib/timezone'
import type { Message, StickerUse } from '../../lib/types'
import { Icon } from '../Icon'
import { month, num } from '../stats/format'
import { Lightbox } from './Lightbox'
import { Sentinel } from './Sentinel'
import { usePaged } from './usePaged'

const TABS = [
  { key: 'visual', label: 'Foto & video' },
  { key: 'stickers', label: 'Stiker' },
  { key: 'voice', label: 'Voice note' },
  { key: 'document', label: 'Dokumen' },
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

  const who = (sender: string | null) => (sender === me ? 'Kamu' : sender ? nameOf(sender) : '')
  const props = { who, onShowInChat }

  return (
    <div className="stats-page gallery">
      <header className="stats-page__bar gallery__bar">
        <div className="gallery__title">
          <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
            <Icon name="arrowLeft" size={22} />
          </button>
          <strong>Media</strong>
        </div>
        <div className="gallery__tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              className="chip"
              aria-selected={tab === t.key}
              aria-pressed={tab === t.key}
              onClick={() => changeTab(t.key)}
            >
              {t.label}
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
}

function Status({ total, noun, loading, error }: { total: number | null; noun: string; loading: boolean; error: string | null }) {
  if (error) return <p className="gallery__status">Gagal memuat: {error}</p>
  if (total == null) return <p className="gallery__status">{loading ? 'Memuat…' : ''}</p>
  return <p className="gallery__status">{total ? `${num(total)} ${noun}` : `Belum ada ${noun}`}</p>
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
  me,
  nameOf,
  onViewing,
}: ListProps & { me: string; nameOf: (n: string) => string; onViewing: (v: boolean) => void }) {
  const { items, total, hasMore, loading, error, loadMore } = usePaged('visual')
  const [open, setOpen] = useState<number | null>(null)
  const groups = useByMonth(items)

  // The viewer gets its own history entry so the phone's back button closes it.
  const show = (i: number) => {
    history.pushState({ inApp: true, viewer: true }, '', location.href)
    setOpen(i)
  }
  const close = useCallback(() => {
    if (history.state?.viewer) history.back()
    else setOpen(null)
  }, [])
  useEffect(() => {
    const onPop = () => !history.state?.viewer && setOpen(null)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => onViewing(open != null), [open, onViewing])

  const showInChat = (seq: number) => {
    setOpen(null)
    // The viewer's history entry becomes the chat's, so back lands on the gallery.
    onShowInChat(seq, history.state?.viewer === true)
  }

  return (
    <>
      <Status total={total} noun="foto & video" loading={loading} error={error} />
      {groups.map((g) => (
        <section key={g.month}>
          <h3 className="gallery__month">{month(g.month)}</h3>
          <div className="media-grid">
            {g.items.map(({ m, i }) => (
              <Tile key={m.seq} m={m} onClick={() => show(i)} />
            ))}
          </div>
        </section>
      ))}
      {hasMore && <Sentinel onVisible={loadMore} label={loading ? 'Memuat…' : ''} />}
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

function Tile({ m, onClick }: { m: Message; onClick: () => void }) {
  const a = m.attachment
  const src = a?.available ? api.mediaUrl(a.id) : null
  const video = m.type === 'video'
  return (
    <button type="button" className="media-tile" onClick={onClick} aria-label={video ? 'Video' : 'Foto'}>
      {!src ? (
        <Icon name={video ? 'video' : 'image'} size={24} />
      ) : video ? (
        // #t= makes browsers paint a frame instead of a black box.
        <video src={`${src}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
      ) : (
        <img src={src} alt="" loading="lazy" decoding="async" />
      )}
      {video && (
        <span className="media-tile__badge">
          <Icon name="video" size={14} />
        </span>
      )}
    </button>
  )
}

function StickerGrid({ who, onShowInChat }: ListProps) {
  const [stickers, setStickers] = useState<StickerUse[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .stickers()
      .then(setStickers)
      .catch((e: Error) => setError(e.message))
  }, [])

  const sent = stickers?.reduce((s, x) => s + x.count, 0) ?? 0
  return (
    <>
      <p className="gallery__status">
        {error
          ? `Gagal memuat: ${error}`
          : stickers
            ? `${num(stickers.length)} stiker berbeda, dikirim ${num(sent)} kali · paling sering dipakai dulu`
            : 'Memuat…'}
      </p>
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

function VoiceList({ who, onShowInChat }: ListProps) {
  const { items, total, hasMore, loading, error, loadMore } = usePaged('voice')
  const { fmt } = useTimeZone()
  const groups = useByMonth(items)
  return (
    <>
      <Status total={total} noun="voice note & audio" loading={loading} error={error} />
      {groups.map((g) => (
        <section key={g.month}>
          <h3 className="gallery__month">{month(g.month)}</h3>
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
                    <audio src={api.mediaUrl(m.attachment.id)} controls preload="none" />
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

function DocumentList({ who, onShowInChat }: ListProps) {
  const { items, total, hasMore, loading, error, loadMore } = usePaged('document')
  const { fmt } = useTimeZone()
  return (
    <>
      <Status total={total} noun="dokumen & kontak" loading={loading} error={error} />
      <ul className="file-list">
        {items.map((m) => {
          const a = m.attachment
          const contact = m.type === 'contact'
          const name = a ? (contact ? a.filename.replace(/\.vcf$/i, '') : a.filename) : 'Dokumen'
          const detail = [contact ? 'Kontak' : extOf(a?.filename, a?.mimeType), formatBytes(a?.size ?? null)]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={m.seq} className="file-row">
              <span className="file-row__icon">
                <Icon name={contact ? 'user' : 'file'} size={20} />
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
