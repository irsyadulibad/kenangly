import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { clock, formatBytes } from '../../lib/format'
import type { Track } from '../../lib/types'
import { Icon } from '../Icon'

interface Props {
  url: string
  file: File
  /** Theme gradient stops, reused for the backdrop and the confetti. */
  colors: string[]
  /** e.g. "1 tahun lalu · Sabtu, 29 November 2025" */
  subtitle: string
  seconds: number
  track: Track | null
  canShare: boolean
  onShare: () => void
  onAgain: () => void
  onClose: () => void
}

const CONFETTI = 150
const CONFETTI_MS = 3200

/** A short confetti burst from the bottom centre, drawn on its own canvas. */
function Confetti({ colors }: { colors: string[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const ctx = c.getContext('2d')!
    const dpr = Math.min(2, devicePixelRatio || 1)
    const resize = () => {
      c.width = c.clientWidth * dpr
      c.height = c.clientHeight * dpr
    }
    resize()
    const palette = [...colors, '#ffffff', '#ffe08a']
    const w = c.width
    const h = c.height
    const parts = Array.from({ length: CONFETTI }, () => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6
      const speed = (9 + Math.random() * 11) * dpr
      return {
        x: w / 2 + (Math.random() - 0.5) * w * 0.25,
        y: h * 0.95,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: (5 + Math.random() * 6) * dpr,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.3,
        color: palette[Math.floor(Math.random() * palette.length)],
        round: Math.random() < 0.3,
      }
    })
    const start = performance.now()
    let raf = 0
    const frame = (now: number) => {
      const t = now - start
      ctx.clearRect(0, 0, w, h)
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - CONFETTI_MS * 0.6) / (CONFETTI_MS * 0.4))
      for (const p of parts) {
        p.vy += 0.32 * dpr
        p.vx *= 0.99
        p.x += p.vx
        p.y += p.vy
        p.rot += p.spin
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        if (p.round) {
          ctx.beginPath()
          ctx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2)
          ctx.fill()
        } else ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
        ctx.restore()
      }
      if (t < CONFETTI_MS) raf = requestAnimationFrame(frame)
      else ctx.clearRect(0, 0, w, h)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [colors])
  return <canvas ref={canvas} className="result__confetti" aria-hidden="true" />
}

/** Full-screen "your video is ready" moment after recording. */
export function ResultScreen({ url, file, colors, subtitle, seconds, track, canShare, onShare, onAgain, onClose }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const [muted, setMuted] = useState(false)

  // Try to play with sound (the record tap counts as a gesture); fall back to muted.
  useEffect(() => {
    const v = video.current
    if (!v) return
    v.play().catch(() => {
      v.muted = true
      setMuted(true)
      void v.play().catch(() => {})
    })
  }, [url])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const ext = file.name.endsWith('.mp4') ? 'MP4' : 'WebM'
  const style = { '--c1': colors[0], '--c2': colors[1] ?? colors[0], '--c3': colors[2] ?? colors[0] } as CSSProperties

  return (
    <div className="result" style={style} role="dialog" aria-modal="true" aria-label="Video siap">
      <div className="result__aurora" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <Confetti colors={colors} />

      <button type="button" className="result__close" onClick={onClose} aria-label="Tutup">
        <Icon name="close" size={20} />
      </button>

      <div className="result__body">
        <div className="result__phone">
          <video ref={video} src={url} playsInline loop controls={false} onClick={(e) => (e.currentTarget.paused ? e.currentTarget.play() : e.currentTarget.pause())} />
          <button
            type="button"
            className="result__mute"
            onClick={() => {
              const v = video.current
              if (!v) return
              v.muted = !v.muted
              setMuted(v.muted)
              if (v.paused) void v.play()
            }}
            aria-label={muted ? 'Nyalakan suara' : 'Matikan suara'}
          >
            <Icon name={muted ? 'mute' : 'music'} size={16} />
          </button>
        </div>

        <div className="result__info">
          <span className="result__kicker">
            <Icon name="sparkle" size={14} />
            Selesai direkam
          </span>
          <h2 className="result__title">Video kenanganmu siap!</h2>
          <p className="result__sub">{subtitle}</p>
          <div className="result__chips">
            <span>{clock(Math.round(seconds))}</span>
            <span>{ext}</span>
            <span>{formatBytes(file.size)}</span>
          </div>

          <div className="result__actions">
            <a className="result__btn result__btn--primary" href={url} download={file.name}>
              <Icon name="download" size={18} />
              Unduh {ext}
            </a>
            {canShare && (
              <button type="button" className="result__btn" onClick={onShare}>
                <Icon name="share" size={18} />
                Bagikan
              </button>
            )}
            <button type="button" className="result__btn result__btn--ghost" onClick={onAgain}>
              <Icon name="shuffle" size={16} />
              Rekam ulang
            </button>
          </div>

          {track && (
            <p className="result__credit">
              Jangan lupa kredit musiknya: “{track.title}” oleh {track.creator || 'tidak diketahui'} · {track.license}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
