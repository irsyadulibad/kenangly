import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

const MAX_SCALE = 5
const TAP_SCALE = 2.5
const DOUBLE_TAP_MS = 300
const MOVE_PX = 8
const SWIPE_PX = 50
const DISMISS_PX = 90

interface View {
  s: number // scale
  x: number // translation from the centre, px
  y: number
}

type Gesture =
  | { kind: 'drag'; x0: number; y0: number; from: View; moved: boolean }
  | { kind: 'pinch'; dist0: number; mid0: { x: number; y: number }; from: View }

const IDENTITY: View = { s: 1, x: 0, y: 0 }

interface Props {
  src: string
  alt: string
  /** Swipe at normal size: 1 = next, -1 = previous. */
  onSwipe: (dir: 1 | -1) => void
  /** A single tap (fired once it is clear no second tap follows). */
  onTap?: () => void
  /** Downward drag at normal size. */
  onDismiss?: () => void
  onZoomChange?: (zoomed: boolean) => void
}

/**
 * A photo that fits the screen and can be zoomed: pinch or wheel around the
 * pointer, double tap/click to toggle, drag to pan while zoomed. At normal
 * size a horizontal drag is a swipe to the neighbouring photo instead.
 */
export function ZoomImage({ src, alt, onSwipe, onTap, onDismiss, onZoomChange }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const [view, setView] = useState<View>(IDENTITY)
  const [animate, setAnimate] = useState(true)
  const current = useRef(view)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<Gesture | null>(null)
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null)
  const tapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(tapTimer.current), [])
  const zoomedNow = view.s > 1
  useEffect(() => onZoomChange?.(zoomedNow), [zoomedNow, onZoomChange])

  const apply = (next: View) => {
    current.current = next
    setView(next)
  }

  /** Viewport point → coordinates relative to the stage centre. */
  const local = (cx: number, cy: number) => {
    const r = stage.current!.getBoundingClientRect()
    return { x: cx - r.left - r.width / 2, y: cy - r.top - r.height / 2 }
  }

  /** Keeps the photo covering the stage edges it overflows. */
  const clamp = (s: number, x: number, y: number): View => {
    const st = stage.current!.getBoundingClientRect()
    const el = img.current!
    const mx = Math.max(0, (el.clientWidth * s - st.width) / 2)
    const my = Math.max(0, (el.clientHeight * s - st.height) / 2)
    return { s, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) }
  }

  /** Scales to s keeping the point p (stage-centre coords) fixed on screen. */
  const zoomAt = (s: number, p: { x: number; y: number }, from: View): View => {
    const next = Math.min(MAX_SCALE, Math.max(1, s))
    const k = next / from.s
    return clamp(next, p.x - (p.x - from.x) * k, p.y - (p.y - from.y) * k)
  }

  const startDrag = (x: number, y: number) => {
    gesture.current = { kind: 'drag', x0: x, y0: y, from: current.current, moved: false }
  }

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const from = current.current
      const s = from.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2)
      setAnimate(true)
      apply(s < 1.02 ? IDENTITY : zoomAt(s, local(e.clientX, e.clientY), from))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  const onPointerDown = (e: ReactPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    setAnimate(false)
    const pts = [...pointers.current.values()]
    if (pts.length === 2) {
      const [a, b] = pts
      gesture.current = {
        kind: 'pinch',
        dist0: Math.hypot(a.x - b.x, a.y - b.y),
        mid0: local((a.x + b.x) / 2, (a.y + b.y) / 2),
        from: current.current,
      }
    } else if (pts.length === 1) startDrag(e.clientX, e.clientY)
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (!g) return

    if (g.kind === 'pinch' && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const mid = local((a.x + b.x) / 2, (a.y + b.y) / 2)
      const zoomed = zoomAt((g.from.s * Math.hypot(a.x - b.x, a.y - b.y)) / g.dist0, g.mid0, g.from)
      // Moving both fingers together also pans.
      apply(clamp(zoomed.s, zoomed.x + mid.x - g.mid0.x, zoomed.y + mid.y - g.mid0.y))
    } else if (g.kind === 'drag') {
      const dx = e.clientX - g.x0
      const dy = e.clientY - g.y0
      if (Math.hypot(dx, dy) > MOVE_PX) g.moved = true
      if (g.from.s > 1) apply(clamp(g.from.s, g.from.x + dx, g.from.y + dy))
    }
  }

  const onPointerUp = (e: ReactPointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return
    const g = gesture.current
    setAnimate(true)

    if (g?.kind === 'pinch') {
      if (current.current.s < 1.05) apply(IDENTITY)
      // Lifting one finger continues as a pan with the other.
      const rest = [...pointers.current.values()][0]
      if (rest) startDrag(rest.x, rest.y)
      else gesture.current = null
      return
    }
    gesture.current = null
    if (!g) return

    const dx = e.clientX - g.x0
    const dy = e.clientY - g.y0
    if (!g.moved) {
      const now = Date.now()
      const tap = lastTap.current
      if (tap && now - tap.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 30) {
        clearTimeout(tapTimer.current)
        lastTap.current = null
        const from = current.current
        apply(from.s > 1 ? IDENTITY : zoomAt(TAP_SCALE, local(e.clientX, e.clientY), from))
      } else {
        lastTap.current = { t: now, x: e.clientX, y: e.clientY }
        clearTimeout(tapTimer.current)
        if (onTap) tapTimer.current = setTimeout(onTap, DOUBLE_TAP_MS)
      }
    } else if (g.from.s === 1 && Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      onSwipe(dx < 0 ? 1 : -1)
    } else if (g.from.s === 1 && dy > DISMISS_PX && dy > Math.abs(dx) * 1.5) {
      onDismiss?.()
    }
  }

  const zoomed = zoomedNow
  return (
    <div
      ref={stage}
      className={`zoom${zoomed ? ' is-zoomed' : ''}${animate ? ' is-animated' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <img
        ref={img}
        src={src}
        alt={alt}
        draggable={false}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
      />
    </div>
  )
}
