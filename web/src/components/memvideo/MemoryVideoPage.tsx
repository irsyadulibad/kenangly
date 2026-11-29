import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { api } from '../../lib/api'
import { nowIso } from '../../lib/format'
import { relativeDay } from '../../lib/relative'
import { offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Memory, Message } from '../../lib/types'
import { Icon } from '../Icon'
import { longDay } from '../stats/format'
import { loadFonts } from '../wrapped/draw'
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
  const [music, setMusic] = useState<string | null>(null)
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
      setRecording(false)
      setPlaying(true)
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
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !recording && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, recording])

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
          <fieldset className="segmented">
            <legend>Tema</legend>
            <div className="segmented__options">
              {(Object.keys(THEMES) as ThemeKey[]).map((k) => (
                <button key={k} type="button" aria-pressed={theme === k} className={theme === k ? 'is-active' : ''} onClick={() => setTheme(k)} disabled={recording}>
                  {THEMES[k].label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="memvideo__row">
            <button type="button" className="wrapped__secondary" onClick={() => setAnchor((a) => a + 1)} disabled={recording || anchors.length < 2}>
              <Icon name="shuffle" size={16} />
              Ganti potongan obrolan
            </button>
            <label className="wrapped__names">
              <input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} disabled={recording} />
              Tampilkan nama
            </label>
          </div>

          <label className="memvideo__music">
            <Icon name="mic" size={16} />
            <span>{music ? 'Ganti musik latar' : 'Tambah musik latar (opsional)'}</span>
            <input
              type="file"
              accept="audio/*"
              disabled={recording}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (!f) return
                if (music) URL.revokeObjectURL(music)
                setMusic(URL.createObjectURL(f))
              }}
            />
          </label>
          {music && (
            <button type="button" className="memories__reset" onClick={() => setMusic(null)} disabled={recording}>
              Hapus musik
            </button>
          )}
          <audio ref={audio} src={music ?? undefined} preload="auto" />

          {canRecord ? (
            <button type="button" className="wrapped__primary memvideo__record" onClick={record} disabled={recording || loading}>
              <span className="memvideo__dot" />
              {recording ? 'Merekam…' : `Rekam video (${duration ? Math.round(duration) : '…'} detik)`}
            </button>
          ) : (
            <p className="memories__empty">Browser ini belum bisa merekam video dari halaman. Coba Chrome atau Safari terbaru.</p>
          )}
          <p className="wrapped__note memvideo__note">
            Video direkam langsung di perangkatmu secara real-time, jadi biarkan layar tetap menyala sampai selesai. Tidak ada yang diunggah.
          </p>

          {result && (
            <div className="memvideo__result">
              <video src={result.url} controls playsInline />
              <div className="wrapped__bulk">
                {canShare && (
                  <button type="button" className="wrapped__primary" onClick={share}>
                    <Icon name="share" size={18} />
                    Bagikan
                  </button>
                )}
                <a className={canShare ? 'wrapped__secondary' : 'wrapped__primary'} href={result.url} download={result.file.name}>
                  <Icon name="download" size={18} />
                  Unduh {result.file.name.endsWith('.mp4') ? 'MP4' : 'WebM'}
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
