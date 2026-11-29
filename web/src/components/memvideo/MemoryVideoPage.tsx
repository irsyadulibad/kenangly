import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { api } from '../../lib/api'
import { nowIso } from '../../lib/format'
import { relativeDay } from '../../lib/relative'
import { offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Memory, Message, Track } from '../../lib/types'
import { Icon } from '../Icon'
import { longDay } from '../stats/format'
import { loadFonts } from '../wrapped/draw'
import { MusicPicker } from './MusicPicker'
import { ResultScreen } from './ResultScreen'
import { buildTimeline, H, THEMES, usable, W, type ThemeKey, type Timeline } from './timeline'

const EXCERPT = 12
const FPS = 30
// H.264 MP4 plays everywhere (iPhone, Instagram, WhatsApp); WebM is the fallback.
// Plain 'video/mp4' last: Chrome may put VP9 in it, which iPhones won't play.
const VIDEO_ONLY = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4']
const WITH_AUDIO = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1.640028,opus',
  'video/mp4;codecs=avc1,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm',
  'video/mp4',
]

/** Each theme starts with music in a matching mood. */
const THEME_MUSIC: Record<ThemeKey, string> = {
  senja: 'romantic guitar',
  malam: 'lofi',
  pastel: 'happy ukulele',
}

const MIN_TRACK_SEC = 30

type Music = { url: string; name: string; track?: Track; file?: boolean }

interface Props {
  participants: string[]
  me: string
  nameOf: (original: string) => string
  onClose: () => void
}

const dayFromUrl = () => new URLSearchParams(location.search).get('day') ?? ''

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

const recorderType = (audio: boolean) =>
  typeof MediaRecorder === 'undefined'
    ? null
    : ((audio ? WITH_AUDIO : VIDEO_ONLY).find((t) => MediaRecorder.isTypeSupported(t)) ?? null)

export function MemoryVideoPage({ participants, me, nameOf, onClose }: Props) {
  const { choice, fmt } = useTimeZone()
  const offset = offsetMinutes(choice)
  const [now] = useState(nowIso)
  const today = fmt.dayKey(now)
  const [day] = useState(dayFromUrl)

  const [memory, setMemory] = useState<Memory | null>(null)
  const [anchor, setAnchor] = useState(0)
  const [excerpt, setExcerpt] = useState<{ messages: Message[]; images: Map<number, HTMLImageElement> } | null>(null)
  const [theme, setTheme] = useState<ThemeKey>('senja')
  const [showNames, setShowNames] = useState(true)
  const [fontsReady, setFontsReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(true)
  const [progress, setProgress] = useState(0)
  const [recording, setRecording] = useState(false)
  const [result, setResult] = useState<{ url: string; file: File } | null>(null)
  // The result opens as its own screen; closed, a row in the panel reopens it.
  const [resultOpen, setResultOpen] = useState(false)
  const [music, setMusic] = useState<Music | null>(null)
  const [musicQuery, setMusicQuery] = useState(THEME_MUSIC.senja)
  const [found, setFound] = useState<{ q: string; tracks: Track[]; error: string | null } | null>(null)
  const [musicOpen, setMusicOpen] = useState(false)
  // The suggested mood follows the theme until the user searches. A track is
  // picked for them once, on open; after that the song only changes on request.
  const followTheme = useRef(true)
  const autoPick = useRef(true)
  const [duration, setDuration] = useState(0)

  const canvas = useRef<HTMLCanvasElement>(null)
  const timeline = useRef<Timeline | null>(null)
  const clock = useRef({ base: 0, startedAt: 0 })
  const audio = useRef<HTMLAudioElement>(null)
  const audioGraph = useRef<{ ctx: AudioContext; gain: GainNode; dest: MediaStreamAudioDestinationNode } | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const canRecord = useMemo(() => recorderType(false) != null, [])

  const other = participants.find((p) => p !== me) ?? me

  useEffect(() => {
    loadFonts().finally(() => setFontsReady(true))
  }, [])

  useEffect(() => {
    if (!day) return
    api
      .memoryDay(day, offset)
      .then(setMemory)
      .catch((e: Error) => setError(e.message))
  }, [day, offset])

  // Pick a contiguous stretch of that day's chat around one of its highlights.
  const anchors = useMemo(
    () => (memory ? [...memory.highlights.map((m) => m.seq), memory.firstSeq].filter((v, i, a) => a.indexOf(v) === i) : []),
    [memory],
  )
  useEffect(() => {
    if (!anchors.length) return
    let live = true
    const seq = anchors[anchor % anchors.length]
    api
      .messages({ around: seq }, 60)
      .then(async (page) => {
        const sameDay = page.messages.filter((m) => fmt.dayKey(m.sentAt) === day && usable(m))
        const at = Math.max(0, sameDay.findIndex((m) => m.seq >= seq))
        const start = Math.max(0, Math.min(at - 2, sameDay.length - EXCERPT))
        const messages = sameDay.slice(start, start + EXCERPT)
        const images = new Map<number, HTMLImageElement>()
        await Promise.all(
          messages
            .filter((m) => m.type !== 'text')
            .map(async (m) => {
              const img = await loadImage(api.mediaUrl(m.attachment!.id))
              if (img) images.set(m.attachment!.id, img)
            }),
        )
        if (live) setExcerpt({ messages, images })
      })
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [anchors, anchor, day, fmt])

  // Look up music for the current mood (the picker's suggestions).
  useEffect(() => {
    let live = true
    api
      .musicSearch(musicQuery)
      .then((tracks) => {
        if (!live) return
        setFound({ q: musicQuery, tracks, error: null })
        // Prefer a track long enough to carry the whole video (unknown length is fine).
        const first = tracks.find((t) => t.duration === 0 || t.duration >= MIN_TRACK_SEC) ?? tracks[0]
        // Only once, on open: after that a theme change keeps the current song.
        if (autoPick.current && first) {
          autoPick.current = false
          setMusic({ url: api.musicUrl(first.id), name: first.title, track: first })
        }
      })
      .catch((e: Error) => live && setFound({ q: musicQuery, tracks: [], error: e.message }))
    return () => {
      live = false
    }
  }, [musicQuery])

  // Rebuild the timeline when anything that changes the picture changes.
  useEffect(() => {
    const c = canvas.current
    if (!c || !excerpt || !memory || !fontsReady) return
    c.width = W
    c.height = H
    timeline.current = buildTimeline(c.getContext('2d')!, {
      messages: excerpt.messages,
      images: excerpt.images,
      me,
      otherName: showNames ? nameOf(other) : null,
      kicker: relativeDay(day, today),
      dateLabel: longDay(day),
      dayCount: memory.count,
      pairLabel: showNames ? `${nameOf(me)} & ${nameOf(other)}` : 'Aku & Kamu',
      time: fmt.time,
      theme,
    })
    setDuration(timeline.current.duration)
    clock.current = { base: 0, startedAt: performance.now() }
    setResult(null)
  }, [excerpt, memory, fontsReady, theme, showNames, me, other, nameOf, day, today, fmt])

  const stopRecording = useCallback(() => {
    const r = recorder.current
    if (r && r.state !== 'inactive') r.stop()
    audio.current?.pause()
  }, [])

  // Animation loop: loops while previewing, stops at the end while recording.
  useEffect(() => {
    let raf = 0
    let lastUi = 0
    const tick = (now: number) => {
      const tl = timeline.current
      if (tl) {
        const { base, startedAt } = clock.current
        let t = playing || recording ? base + (now - startedAt) / 1000 : base
        if (recording && t >= tl.duration) {
          t = tl.duration
          stopRecording()
        } else if (!recording && t >= tl.duration) {
          t %= tl.duration
          clock.current = { base: t, startedAt: now }
          if (audio.current && playing) audio.current.currentTime = 0
        }
        tl.draw(t)
        if (now - lastUi > 100) {
          lastUi = now
          setProgress(t / tl.duration)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, recording, stopRecording])

  const currentT = () => {
    const tl = timeline.current
    if (!tl) return 0
    const { base, startedAt } = clock.current
    return playing ? (base + (performance.now() - startedAt) / 1000) % tl.duration : base
  }

  const togglePlay = () => {
    const t = currentT()
    clock.current = { base: t, startedAt: performance.now() }
    if (playing) audio.current?.pause()
    else if (audio.current && music) {
      audio.current.currentTime = t
      void audio.current.play()
    }
    setPlaying(!playing)
  }

  const seek = (fraction: number) => {
    const tl = timeline.current
    if (!tl) return
    const t = fraction * tl.duration
    clock.current = { base: t, startedAt: performance.now() }
    if (audio.current) audio.current.currentTime = t
    setProgress(fraction)
  }

  /** Routes the music through Web Audio once, so it can be recorded and faded. */
  const ensureAudioGraph = () => {
    if (audioGraph.current || !audio.current) return audioGraph.current
    const ctx = new AudioContext()
    const src = ctx.createMediaElementSource(audio.current)
    const gain = ctx.createGain()
    const dest = ctx.createMediaStreamDestination()
    src.connect(gain)
    gain.connect(ctx.destination)
    gain.connect(dest)
    audioGraph.current = { ctx, gain, dest }
    return audioGraph.current
  }

  const record = async () => {
    const c = canvas.current
    const tl = timeline.current
    const mimeType = recorderType(!!music)
    if (!c || !tl || !mimeType) return
    setResult(null)
    const stream = c.captureStream(FPS)
    const graph = music ? ensureAudioGraph() : null
    if (graph && audio.current) {
      await graph.ctx.resume()
      const { gain, ctx } = graph
      gain.gain.cancelScheduledValues(ctx.currentTime)
      gain.gain.setValueAtTime(1, ctx.currentTime)
      gain.gain.setValueAtTime(1, ctx.currentTime + Math.max(0, tl.duration - 1.8))
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + tl.duration)
      graph.dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track))
      audio.current.currentTime = 0
      void audio.current.play()
    }

    const chunks: Blob[] = []
    const r = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 })
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    r.onstop = () => {
      const type = mimeType.split(';')[0]
      const blob = new Blob(chunks, { type })
      const file = new File([blob], `kenangan-${day}.${type === 'video/mp4' ? 'mp4' : 'webm'}`, { type })
      setResult({ url: URL.createObjectURL(blob), file })
      setResultOpen(true)
      setRecording(false)
      // The result screen plays the video; keep the preview still behind it.
      setPlaying(false)
      clock.current = { base: 0, startedAt: performance.now() }
      if (graph) graph.gain.gain.cancelScheduledValues(graph.ctx.currentTime)
    }
    recorder.current = r
    clock.current = { base: 0, startedAt: performance.now() }
    setRecording(true)
    r.start(250)
  }

  useEffect(() => () => stopRecording(), [stopRecording])
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !recording && !musicOpen && !resultOpen && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, recording, musicOpen, resultOpen])

  const replaceMusic = (next: Music | null) => {
    audio.current?.pause()
    if (music?.file) URL.revokeObjectURL(music.url)
    setMusic(next)
  }
  const clearMusic = () => {
    autoPick.current = false
    replaceMusic(null)
  }

  const share = async () => {
    if (!result) return
    try {
      await navigator.share({ files: [result.file], title: 'Kenangan' })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    }
  }
  const canShare = !!result && typeof navigator.canShare === 'function' && navigator.canShare({ files: [result.file] })

  const loading = !excerpt || !memory || !fontsReady

  return (
    <div className="stats-page memvideo">
      <header className="stats-page__bar">
        <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose} disabled={recording}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="chat-header__text">
          <strong>Video kenangan</strong>
          <small>{day ? `${relativeDay(day, today)} · ${longDay(day)}` : 'Pilih hari dari halaman Kenangan'}</small>
        </div>
      </header>

      {error && <p className="gallery__status">Gagal: {error}</p>}

      <div className="memvideo__layout">
        <div className="memvideo__stage">
          <canvas ref={canvas} width={W} height={H} className={loading ? 'is-loading' : ''} aria-label="Pratinjau video" />
          {loading && !error && <span className="memvideo__loading">Menyiapkan…</span>}
          {music && !loading && (
            // Shown over the preview only; the recording captures the canvas, not this.
            <button
              type="button"
              className={`memvideo__sticker${playing && !recording ? ' is-playing' : ''}`}
              onClick={() => !recording && setMusicOpen(true)}
              aria-label={`Musik: ${music.name}. Ganti musik`}
              title="Ganti musik (tidak ikut terekam di video)"
            >
              <span className="memvideo__eq" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              {(() => {
                const label = (
                  <>
                    {music.name}
                    {music.track?.creator && <em> · {music.track.creator}</em>}
                  </>
                )
                // Long titles loop: two copies slide by exactly one copy's width.
                const long = (music.name + (music.track?.creator ?? '')).length > 24
                return (
                  <span className={`memvideo__marquee${long ? ' is-long' : ''}`}>
                    {long ? (
                      <span>
                        <span className="memvideo__marquee-copy">{label}</span>
                        <span className="memvideo__marquee-copy" aria-hidden="true">
                          {label}
                        </span>
                      </span>
                    ) : (
                      <span>{label}</span>
                    )}
                  </span>
                )
              })()}
            </button>
          )}
          {recording && (
            <span className="memvideo__rec">
              <i /> Merekam… {Math.round(progress * 100)}%
            </span>
          )}
          <div className="memvideo__transport">
            <button type="button" className="memvideo__play" onClick={togglePlay} disabled={recording || loading} aria-label={playing ? 'Jeda' : 'Putar'}>
              <Icon name={playing ? 'pause' : 'play'} size={20} />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={progress}
              disabled={recording || loading}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label="Posisi"
              style={{ '--progress': `${progress * 100}%` } as CSSProperties}
            />
          </div>
        </div>

        <div className="memvideo__panel">
          <section className="memvideo__card">
            <h2 className="memvideo__label">Tema</h2>
            <div className="memvideo__themes" role="radiogroup" aria-label="Tema">
              {(Object.keys(THEMES) as ThemeKey[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={theme === k}
                  className={`memvideo__theme${theme === k ? ' is-active' : ''}`}
                  onClick={() => {
                    setTheme(k)
                    if (followTheme.current) setMusicQuery(THEME_MUSIC[k])
                  }}
                  disabled={recording}
                >
                  <span className="memvideo__swatch" style={{ background: `linear-gradient(160deg, ${THEMES[k].bg.join(', ')})` }} />
                  {THEMES[k].label}
                </button>
              ))}
            </div>
          </section>

          <section className="memvideo__card memvideo__list">
            <div className="memvideo__item">
              <div>
                <strong>Potongan obrolan</strong>
                <small>{anchors.length > 1 ? `${(anchor % anchors.length) + 1} dari ${anchors.length}` : 'Hanya satu potongan'}</small>
              </div>
              <button type="button" className="memvideo__chip" onClick={() => setAnchor((a) => a + 1)} disabled={recording || anchors.length < 2}>
                <Icon name="shuffle" size={16} />
                Ganti
              </button>
            </div>
            <label className="memvideo__item">
              <div>
                <strong>Tampilkan nama</strong>
                <small>{showNames ? `${nameOf(me)} & ${nameOf(other)}` : 'Aku & Kamu'}</small>
              </div>
              <input type="checkbox" className="switch" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} disabled={recording} />
            </label>
            <div className="memvideo__item">
              <span className="memvideo__music-icon" aria-hidden="true">
                <Icon name="music" size={18} />
              </span>
              <div className="memvideo__music-text">
                <strong>{music ? music.name : 'Tanpa musik'}</strong>
                <small>
                  {music?.track
                    ? `${music.track.creator || 'Tidak diketahui'} · ${music.track.license}`
                    : music?.file
                      ? 'File dari perangkatmu'
                      : 'Pilih musik latar untuk videonya'}
                </small>
              </div>
              <button type="button" className="memvideo__chip" onClick={() => setMusicOpen(true)} disabled={recording}>
                {music ? 'Ganti' : 'Pilih'}
              </button>
            </div>
          </section>

          {musicOpen && (
          <MusicPicker
            query={musicQuery}
            tracks={found?.q === musicQuery ? found.tracks : null}
            error={found?.q === musicQuery ? found.error : null}
            selected={music?.file ? 'file' : (music?.track?.id ?? null)}
            current={music?.track ?? null}
            fileName={music?.file ? music.name : null}
            disabled={recording}
            videoSeconds={duration}
            onQuery={(q) => {
              followTheme.current = false
              setMusicQuery(q)
            }}
            onPick={(t) => {
              autoPick.current = false
              followTheme.current = false
              replaceMusic({ url: api.musicUrl(t.id), name: t.title, track: t })
            }}
            onFile={(f) => {
              autoPick.current = false
              followTheme.current = false
              replaceMusic({ url: URL.createObjectURL(f), name: f.name, file: true })
            }}
            onClear={clearMusic}
            onClose={() => setMusicOpen(false)}
          />
          )}
          <audio
            ref={audio}
            src={music?.url}
            preload="auto"
            // A new track while the preview runs joins in at the current spot.
            onLoadedData={(e) => {
              if (!playing || recording) return
              e.currentTarget.currentTime = currentT()
              void e.currentTarget.play()
            }}
          />

          {canRecord ? (
            <button
              type="button"
              className={`memvideo__record${recording ? ' is-recording' : ''}`}
              onClick={record}
              disabled={recording || loading}
            >
              {recording && (
                // The outline fills clockwise as the recording progresses.
                <svg className="memvideo__ring" aria-hidden="true">
                  <rect className="memvideo__ring-track" pathLength={100} />
                  <rect className="memvideo__ring-fill" pathLength={100} style={{ strokeDashoffset: 100 - progress * 100 }} />
                </svg>
              )}
              <span className="memvideo__dot" />
              {recording ? (
                // Just the seconds left, counting down; the outline shows the rest.
                <span className="memvideo__countdown" aria-live="off">
                  {Math.max(0, Math.ceil(duration * (1 - progress)))} detik
                </span>
              ) : (
                <span>
                  Rekam video
                  <small>{duration ? `${Math.round(duration)} detik` : 'Menyiapkan…'}</small>
                </span>
              )}
            </button>
          ) : (
            <p className="memories__empty">Browser ini belum bisa merekam video dari halaman. Coba Chrome atau Safari terbaru.</p>
          )}
          <p className="memvideo__note">
            Direkam langsung di perangkatmu secara real-time, jadi biarkan layar tetap menyala sampai selesai. Tidak ada yang diunggah.
          </p>

          {result && !resultOpen && (
            <button type="button" className="memvideo__last" onClick={() => setResultOpen(true)}>
              <video src={`${result.url}#t=0.5`} muted playsInline preload="metadata" tabIndex={-1} />
              <span>
                <strong>Hasil rekaman terakhir</strong>
                <small>Ketuk untuk melihat, unduh atau bagikan</small>
              </span>
              <Icon name="chevronRight" size={20} />
            </button>
          )}
        </div>
      </div>
      {result && resultOpen && (
        <ResultScreen
          url={result.url}
          file={result.file}
          colors={THEMES[theme].bg}
          subtitle={`${relativeDay(day, today)} · ${longDay(day)}`}
          seconds={duration}
          track={music?.track ?? null}
          canShare={canShare}
          onShare={share}
          onAgain={() => {
            setResultOpen(false)
            void record()
          }}
          onClose={() => setResultOpen(false)}
        />
      )}
    </div>
  )
}
