import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { api } from '../../lib/api'
import { choiceLabel, offsetMinutes, useTimeZone } from '../../lib/timezone'
import type { Stats } from '../../lib/types'
import { Icon } from '../Icon'
import { loadFonts } from './draw'
import { SIZES, SLIDES, type Format, type Slide, type WrappedData } from './slides'

interface Props {
  participants: string[]
  me: string
  nameOf: (original: string) => string
  onClose: () => void
}

const canShareFiles = () =>
  typeof navigator.canShare === 'function' &&
  navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('toBlob failed'))), 'image/png'))
}

export function WrappedPage({ participants, me, nameOf, onClose }: Props) {
  const { choice } = useTimeZone()
  const offset = offsetMinutes(choice)
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [format, setFormat] = useState<Format>('story')
  const [showNames, setShowNames] = useState(true)
  const [fontsReady, setFontsReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const canvases = useRef(new Map<string, HTMLCanvasElement>())
  const track = useRef<HTMLDivElement>(null)
  const shareable = useMemo(() => canShareFiles(), [])

  useEffect(() => {
    loadFonts().finally(() => setFontsReady(true))
  }, [])

  useEffect(() => {
    api
      .stats(offset)
      .then(setStats)
      .catch((e: Error) => setError(e.message))
  }, [offset])

  /** Scroll offset that puts each slide at the snap line, clamped to what the track can reach. */
  const stops = useCallback(() => {
    const t = track.current
    if (!t) return []
    const pad = (t.children[0] as HTMLElement).offsetLeft // = the snap padding
    const max = t.scrollWidth - t.clientWidth
    return Array.from(t.children, (el) => Math.min(Math.max(0, (el as HTMLElement).offsetLeft - pad), max))
  }, [])

  const goTo = useCallback(
    (i: number) => {
      const left = stops()[Math.max(0, Math.min(SLIDES.length - 1, i))]
      if (left != null) track.current?.scrollTo({ left, behavior: 'smooth' })
    },
    [stops],
  )

  /** Next/previous reachable position; near the end several slides share one. */
  const step = useCallback(
    (dir: 1 | -1) => {
      const t = track.current
      if (!t) return
      const cur = t.scrollLeft
      const all = stops()
      const left = dir > 0 ? all.find((p) => p > cur + 4) : all.findLast((p) => p < cur - 4)
      if (left != null) t.scrollTo({ left, behavior: 'smooth' })
    },
    [stops],
  )

  const [edges, setEdges] = useState({ start: true, end: false })

  // The slide nearest the snap line; the last one once scrolled to the end.
  const onScroll = useCallback(() => {
    const t = track.current
    if (!t) return
    const end = t.scrollLeft >= t.scrollWidth - t.clientWidth - 2
    setEdges({ start: t.scrollLeft <= 2, end })
    if (end) return setActive(SLIDES.length - 1)
    let best = 0
    let dist = Infinity
    stops().forEach((p, i) => {
      const d = Math.abs(p - t.scrollLeft)
      if (d < dist) [best, dist] = [i, d]
    })
    setActive(best)
  }, [stops])

  // Slide sizes change with the format (and the window).
  useEffect(() => {
    const t = track.current
    if (!t) return
    const ro = new ResizeObserver(onScroll)
    ro.observe(t)
    return () => ro.disconnect()
  }, [onScroll, format, stats])

  // Mouse drag to scroll (touch already swipes natively).
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const t = track.current
    if (!t || e.pointerType !== 'mouse' || e.button !== 0) return
    drag.current = { x: e.clientX, left: t.scrollLeft, moved: false }
    const move = (ev: PointerEvent) => {
      const d = drag.current
      if (!d) return
      const dx = ev.clientX - d.x
      if (!d.moved && Math.abs(dx) > 5) {
        d.moved = true
        t.classList.add('is-dragging')
      }
      if (d.moved) t.scrollLeft = d.left - dx
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const d = drag.current
      drag.current = null
      if (!d?.moved) return
      suppressClick.current = true
      t.classList.remove('is-dragging')
      // Settle on the next stop in the drag direction once it went past a small threshold.
      const dx = ev.clientX - d.x
      const all = stops()
      const cur = t.scrollLeft
      let left = all.reduce((a, p) => (Math.abs(p - cur) < Math.abs(a - cur) ? p : a), all[0])
      if (Math.abs(dx) > 40 && Math.abs(left - d.left) < 4) {
        left = (dx < 0 ? all.find((p) => p > d.left + 4) : all.findLast((p) => p < d.left - 4)) ?? left
      }
      t.scrollTo({ left, behavior: 'smooth' })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const onClickCapture = (e: ReactMouseEvent) => {
    if (!suppressClick.current) return
    suppressClick.current = false
    e.stopPropagation()
    e.preventDefault()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') step(1)
      else if (e.key === 'ArrowLeft') step(-1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, step])

  const data = useMemo<WrappedData | null>(() => {
    if (!stats || stats.total === 0) return null
    const label = choiceLabel(choice)
    const zone = choice === 'device' ? (label.match(/\((.*)\)/)?.[1] ?? '') : label.split(' ')[0]
    // Without names: the viewer is "Aku", the other person "Kamu".
    const display = (n: string) => (showNames ? nameOf(n) : n === me ? 'Aku' : 'Kamu')
    const person = (n: string) => {
      const p = stats.people.find((x) => x.name === n)
      return { name: display(n), messages: p?.messages ?? 0, words: p?.words ?? 0, starts: p?.starts ?? 0, fastPct: p?.replyFastPct ?? null }
    }
    const [a, b] = participants
    return {
      a: person(a),
      b: person(b ?? a),
      total: stats.total,
      words: stats.people.reduce((s, p) => s + p.words, 0),
      firstDay: stats.firstDay,
      lastDay: stats.lastDay,
      days: stats.days,
      activeDays: stats.activeDays,
      streak: stats.longestStreak,
      busiest: stats.busiestDay,
      hours: Array.from({ length: 24 }, (_, h) => stats.heatmap.reduce((s, row) => s + row[h], 0)),
      emoji: stats.topEmoji,
      zone,
    }
  }, [stats, participants, me, nameOf, showNames, choice])

  // Redraw every slide at full resolution whenever inputs change.
  useEffect(() => {
    if (!data || !fontsReady) return
    const [w, h] = SIZES[format]
    for (const slide of SLIDES) {
      const c = canvases.current.get(slide.id)
      if (!c) continue
      c.width = w
      c.height = h
      const ctx = c.getContext('2d')!
      ctx.clearRect(0, 0, w, h)
      slide.draw(ctx, w, h, data)
    }
  }, [data, format, fontsReady])

  const fileName = (s: Slide) => `wrapped-${s.id}-${format}.png`

  const download = async (s: Slide) => {
    const c = canvases.current.get(s.id)
    if (!c) return
    const url = URL.createObjectURL(await toBlob(c))
    const a = document.createElement('a')
    a.href = url
    a.download = fileName(s)
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  const share = async (slides: Slide[]) => {
    setBusy(true)
    try {
      const files = await Promise.all(
        slides.map(async (s) => new File([await toBlob(canvases.current.get(s.id)!)], fileName(s), { type: 'image/png' })),
      )
      await navigator.share({ files, title: 'Wrapped' })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const downloadAll = async () => {
    setBusy(true)
    for (const s of SLIDES) {
      await download(s)
      await new Promise((r) => setTimeout(r, 350)) // browsers drop rapid-fire downloads
    }
    setBusy(false)
  }

  return (
    <div className="stats-page wrapped">
      <header className="stats-page__bar">
        <button type="button" className="icon-button" aria-label="Kembali" onClick={onClose}>
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="chat-header__text">
          <strong>Wrapped</strong>
          <small>Gambar siap dibagikan ke sosmed</small>
        </div>
      </header>

      <div className="wrapped__controls">
        <div className="wrapped__format" role="radiogroup" aria-label="Ukuran">
          {(['story', 'feed'] as const).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={format === f} className={format === f ? 'is-active' : ''} onClick={() => setFormat(f)}>
              {f === 'story' ? 'Story' : 'Feed'}
              <small>{f === 'story' ? '9:16' : '4:5'}</small>
            </button>
          ))}
        </div>
        <label className="wrapped__names">
          Tampilkan nama
          <input type="checkbox" className="switch" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} />
        </label>
      </div>

      {error && <p className="gallery__status">Gagal: {error}</p>}
      {!data && !error && <div className="chat-status">Menyiapkan…</div>}

      {data && (
        <>
          <div
            ref={track}
            className={`wrapped__slides wrapped__slides--${format}`}
            onScroll={onScroll}
            onPointerDown={onPointerDown}
            onClickCapture={onClickCapture}
          >
              {SLIDES.map((s, i) => (
                <figure key={s.id} className={`wrapped__slide${i === active ? ' is-active' : ''}`}>
                  <canvas
                    ref={(el) => {
                      if (el) canvases.current.set(s.id, el)
                      else canvases.current.delete(s.id)
                    }}
                    aria-label={s.label}
                    onClick={() => goTo(i)}
                  />
                  <figcaption>
                    <span className="wrapped__caption">
                      <small>
                        {i + 1}/{SLIDES.length}
                      </small>
                      {s.label}
                    </span>
                    <span className="wrapped__actions">
                      <button type="button" className="wrapped__mini" aria-label={`Unduh ${s.label}`} title="Unduh" onClick={() => download(s)}>
                        <Icon name="download" size={17} />
                      </button>
                      {shareable && (
                        <button type="button" className="wrapped__mini" aria-label={`Bagikan ${s.label}`} title="Bagikan" onClick={() => share([s])} disabled={busy}>
                          <Icon name="share" size={17} />
                        </button>
                      )}
                    </span>
                  </figcaption>
                </figure>
              ))}
          </div>

          <div className="wrapped__pager">
            <button type="button" className="wrapped__nav" aria-label="Sebelumnya" onClick={() => step(-1)} disabled={edges.start}>
              <Icon name="arrowLeft" size={18} />
            </button>
            <div className="wrapped__dots" role="tablist" aria-label="Slide">
              {SLIDES.map((s, i) => (
                <button key={s.id} type="button" role="tab" aria-selected={i === active} aria-label={s.label} className={i === active ? 'is-active' : ''} onClick={() => goTo(i)} />
              ))}
            </div>
            <button type="button" className="wrapped__nav wrapped__nav--next" aria-label="Berikutnya" onClick={() => step(1)} disabled={edges.end}>
              <Icon name="arrowLeft" size={18} />
            </button>
          </div>

          <footer className="wrapped__footer">
            <div className="wrapped__bulk">
              {shareable && (
                <button type="button" className="wrapped__primary" onClick={() => share(SLIDES)} disabled={busy}>
                  <Icon name="share" size={18} />
                  Bagikan semua
                </button>
              )}
              <button type="button" className={shareable ? 'wrapped__secondary' : 'wrapped__primary'} onClick={downloadAll} disabled={busy}>
                <Icon name="download" size={18} />
                Unduh semua ({SLIDES.length})
              </button>
            </div>
            <p className="wrapped__note">Gambar dibuat di perangkatmu; tidak ada yang diunggah ke mana pun.</p>
          </footer>
        </>
      )}
    </div>
  )
}
