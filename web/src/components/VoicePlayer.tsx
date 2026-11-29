import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { clock } from '../lib/format'
import { Icon } from './Icon'

const SPEEDS = [1, 1.5, 2]
/** Starting one player pauses the others, like WhatsApp. */
const PLAY_EVENT = 'personal-chat:voice-play'

interface Props {
  src: string
  /** Known up front from link-media; otherwise read once metadata loads. */
  duration: number | null
  /** Rendered at the start, e.g. an avatar or mic badge. */
  label?: string
}

export function VoicePlayer({ src, duration, label }: Props) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [dur, setDur] = useState(duration ?? 0)
  const [speed, setSpeed] = useState(1)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const onOther = (e: Event) => (e as CustomEvent).detail !== audio.current && audio.current?.pause()
    window.addEventListener(PLAY_EVENT, onOther)
    return () => window.removeEventListener(PLAY_EVENT, onOther)
  }, [])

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

  const progress = dur ? Math.min(1, time / dur) : 0

  return (
    <div className={`voice${playing ? ' is-playing' : ''}`}>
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
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d)) setDur(d)
          e.currentTarget.playbackRate = speed
        }}
        onError={() => setFailed(true)}
      />
      <button type="button" className="voice__play" aria-label={playing ? 'Jeda' : 'Putar'} onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} size={22} />
      </button>
      <div className="voice__body">
        <input
          type="range"
          className="voice__seek"
          min={0}
          max={dur || 1}
          step={0.1}
          value={time}
          aria-label="Posisi"
          style={{ '--progress': `${progress * 100}%` } as CSSProperties}
          onChange={(e) => {
            const t = Number(e.target.value)
            setTime(t)
            if (audio.current) audio.current.currentTime = t
          }}
        />
        <span className="voice__info">
          {failed ? 'Tidak bisa diputar di browser ini' : clock(playing || time ? time : dur)}
          {label && <span className="voice__label">{label}</span>}
        </span>
      </div>
      <button type="button" className="voice__speed" onClick={cycleSpeed} aria-label="Kecepatan putar">
        {speed}×
      </button>
    </div>
  )
}
