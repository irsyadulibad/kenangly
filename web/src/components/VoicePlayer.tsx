import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { clock } from '../lib/format'
import { BARS, cachedWaveform, loadWaveform, placeholderWaveform } from '../lib/waveform'
import { Icon } from './Icon'

const SPEEDS = [1, 1.5, 2]
/** Starting one player pauses the others, like WhatsApp. */
const PLAY_EVENT = 'personal-chat:voice-play'

interface Props {
  src: string
  /** Known up front from link-media; otherwise read once metadata loads. */
  duration: number | null
  /** Sender's display name: shown as an avatar with a mic badge, like WhatsApp. */
  sender?: string
  mine?: boolean
}

/** WhatsApp-style voice note: play button, waveform you can tap or drag to seek, speed. */
export function VoicePlayer({ src, duration, sender, mine = false }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const wave = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [dur, setDur] = useState(duration ?? 0)
  const [speed, setSpeed] = useState(1)
  const [failed, setFailed] = useState(false)
  const [bars, setBars] = useState<number[] | null>(() => cachedWaveform(src))
  const [scrubbing, setScrubbing] = useState(false)

  useEffect(() => {
    const onOther = (e: Event) => (e as CustomEvent).detail !== audio.current && audio.current?.pause()
    window.addEventListener(PLAY_EVENT, onOther)
    return () => window.removeEventListener(PLAY_EVENT, onOther)
  }, [])

  // Decode the real waveform once the bubble is near the screen.
  useEffect(() => {
    if (bars) return
    const el = root.current
    if (!el) return
    let live = true
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        loadWaveform(src).then((b) => live && setBars(b ?? placeholderWaveform(src)))
      },
      { rootMargin: '300px 0px' },
    )
    io.observe(el)
    return () => {
      live = false
      io.disconnect()
    }
  }, [src, bars])

  const toggle = () => {
    const a = audio.current
    if (!a) return
    if (a.paused) {
      window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: a }))
      a.play().catch(() => setFailed(true))
    } else a.pause()
  }

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
    setSpeed(next)
    if (audio.current) audio.current.playbackRate = next
  }

  const seekTo = (t: number) => {
    const clamped = Math.max(0, Math.min(dur || 0, t))
    setTime(clamped)
    if (audio.current) audio.current.currentTime = clamped
  }

  const seekPointer = (e: ReactPointerEvent) => {
    const r = wave.current!.getBoundingClientRect()
    seekTo(((e.clientX - r.left) / r.width) * dur)
  }

  const onWaveKey = (e: ReactKeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key]
    if (step) {
      e.preventDefault()
      seekTo(time + step * 2)
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      toggle()
    }
  }

  const progress = dur ? Math.min(1, time / dur) : 0
  const shown = bars ?? placeholderWaveform(src)
  const played = progress * BARS
  // The speed chip takes the avatar's place while it matters, like WhatsApp.
  const showSpeed = playing || speed !== 1 || time > 0

  return (
    <div ref={root} className={`voice${playing ? ' is-playing' : ''}${bars ? '' : ' is-loading'}`}>
      <audio
        ref={audio}
        src={src}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setTime(0)
        }}
        onTimeUpdate={(e) => !scrubbing && setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d)) setDur(d)
          e.currentTarget.playbackRate = speed
        }}
        onError={() => setFailed(true)}
      />
      {showSpeed ? (
        <button type="button" className="voice__speed" onClick={cycleSpeed} aria-label={`Kecepatan putar ${speed}×`}>
          {speed}×
        </button>
      ) : (
        sender && (
          <span className={`voice__avatar${mine ? ' is-mine' : ''}`} aria-hidden="true">
            {[...sender.trim()][0]?.toUpperCase() ?? '?'}
            <span className="voice__mic">
              <Icon name="mic" size={11} />
            </span>
          </span>
        )
      )}

      <button type="button" className="voice__play" aria-label={playing ? 'Jeda' : 'Putar'} onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} size={26} />
      </button>

      <div
        ref={wave}
        className="voice__wave"
        role="slider"
        tabIndex={0}
        aria-label="Posisi pesan suara"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${clock(time)} dari ${clock(dur)}`}
        onKeyDown={onWaveKey}
        onPointerDown={(e) => {
          if (!dur) return
          e.currentTarget.setPointerCapture(e.pointerId)
          setScrubbing(true)
          seekPointer(e)
        }}
        onPointerMove={(e) => scrubbing && seekPointer(e)}
        onPointerUp={() => setScrubbing(false)}
        onPointerCancel={() => setScrubbing(false)}
      >
        {shown.map((h, i) => (
          <span key={i} className={`voice__bar${i < played ? ' is-played' : ''}`} style={{ height: `${Math.round(h * 100)}%` }} />
        ))}
        <span className="voice__head" style={{ left: `${progress * 100}%` }} aria-hidden="true" />
      </div>
      <span className="voice__info">{failed ? 'Tidak bisa diputar di browser ini' : clock(playing || time ? time : dur)}</span>
    </div>
  )
}
