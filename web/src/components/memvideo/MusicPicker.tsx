import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { clock } from '../../lib/format'
import type { Track } from '../../lib/types'
import { Icon } from '../Icon'

/** Mood chips; the query is what is sent to the music catalogue. */
const MOODS = [
  { label: 'Romantis', q: 'romantic guitar' },
  { label: 'Ceria', q: 'happy upbeat' },
  { label: 'Santai', q: 'lofi' },
  { label: 'Sendu', q: 'sad piano' },
  { label: 'Nostalgia', q: 'nostalgic' },
  { label: 'Piano', q: 'love piano' },
]

interface Props {
  query: string
  /** Tracks for the query, or null while loading. */
  tracks: Track[] | null
  error: string | null
  /** Id of the chosen catalogue track, 'file' for an own file, null for none. */
  selected: string | null
  fileName: string | null
  disabled: boolean
  /** Video length, to flag tracks that end before it. */
  videoSeconds: number
  onQuery: (q: string) => void
  onPick: (t: Track) => void
  onFile: (f: File) => void
  onClear: () => void
}

/** Background music: mood chips, search, a short preview per track, or an own file. */
export function MusicPicker({ query, tracks, error, selected, fileName, disabled, videoSeconds, onQuery, onPick, onFile, onClear }: Props) {
  const [text, setText] = useState('')
  const [previewing, setPreviewing] = useState<string | null>(null)
  const preview = useRef<HTMLAudioElement | null>(null)

  const stopPreview = () => {
    preview.current?.pause()
    preview.current = null
    setPreviewing(null)
  }
  useEffect(() => () => preview.current?.pause(), [])

  const togglePreview = (t: Track) => {
    if (previewing === t.id) return stopPreview()
    preview.current?.pause()
    const a = new Audio(api.musicUrl(t.id))
    a.volume = 0.8
    a.onended = () => setPreviewing((p) => (p === t.id ? null : p))
    void a.play().catch(() => setPreviewing(null))
    preview.current = a
    setPreviewing(t.id)
  }

  const chosen = tracks?.find((t) => t.id === selected) ?? null
  const mood = MOODS.find((m) => m.q === query)

  return (
    <section className="memvideo__card music">
      <div className="music__head">
        <h2 className="memvideo__label">Musik latar</h2>
        {selected && (
          <button type="button" className="music__none" onClick={onClear} disabled={disabled}>
            Tanpa musik
          </button>
        )}
      </div>

      <div className="music__moods" role="group" aria-label="Mood musik">
        {MOODS.map((m) => (
          <button
            key={m.q}
            type="button"
            className="chip"
            aria-pressed={query === m.q}
            disabled={disabled}
            onClick={() => {
              stopPreview()
              onQuery(m.q)
            }}
          >
            {m.label}
          </button>
        ))}
      </div>

      <form
        className="music__search"
        onSubmit={(e) => {
          e.preventDefault()
          const q = text.trim()
          if (q) {
            stopPreview()
            onQuery(q)
          }
        }}
      >
        <Icon name="search" size={16} />
        <input
          type="search"
          value={text}
          placeholder="Cari musik, mis. acoustic love"
          enterKeyHint="search"
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
        />
      </form>

      <div className="music__list" aria-busy={!tracks}>
        {!tracks && !error && <p className="music__status">Mencari musik {mood ? mood.label.toLowerCase() : `“${query}”`}…</p>}
        {error && <p className="music__status">Gagal memuat musik: {error}</p>}
        {tracks?.length === 0 && <p className="music__status">Tidak ada musik untuk “{query}”. Coba mood lain.</p>}
        {tracks?.map((t) => (
          <div key={t.id} className={`music__track${t.id === selected ? ' is-selected' : ''}`}>
            <button
              type="button"
              className={`music__preview${previewing === t.id ? ' is-playing' : ''}`}
              onClick={() => togglePreview(t)}
              aria-label={previewing === t.id ? `Hentikan ${t.title}` : `Dengarkan ${t.title}`}
              disabled={disabled}
            >
              <Icon name={previewing === t.id ? 'pause' : 'play'} size={16} />
            </button>
            <button type="button" className="music__pick" onClick={() => onPick(t)} disabled={disabled}>
              <span className="music__title">{t.title || 'Tanpa judul'}</span>
              <span className="music__meta">
                {t.creator || 'Tidak diketahui'}
                {t.duration > 0 && ` · ${clock(t.duration)}`}
                {t.duration > 0 && videoSeconds > 0 && t.duration < videoSeconds && <em className="music__short"> · lebih pendek dari video</em>}
              </span>
            </button>
            <span className="music__check" aria-hidden="true">
              {t.id === selected && <Icon name="check" size={14} />}
            </span>
          </div>
        ))}
      </div>

      <div className="music__foot">
        <label className={`music__file${disabled ? ' is-disabled' : ''}`}>
          <Icon name="file" size={14} />
          {selected === 'file' && fileName ? fileName : 'Pakai file sendiri'}
          <input
            type="file"
            accept="audio/*"
            disabled={disabled}
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) {
                stopPreview()
                onFile(f)
              }
            }}
          />
        </label>
      </div>

      {chosen && (
        <p className="music__credit">
          Musik: <a href={chosen.sourceUrl} target="_blank" rel="noreferrer">“{chosen.title}”</a> oleh {chosen.creator || 'tidak diketahui'} ·{' '}
          <a href={chosen.licenseUrl} target="_blank" rel="noreferrer">
            {chosen.license}
          </a>
          . Cantumkan kredit ini saat membagikan videonya.
        </p>
      )}
    </section>
  )
}
