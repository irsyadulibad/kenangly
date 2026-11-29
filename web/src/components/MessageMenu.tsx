import { useEffect, useLayoutEffect, useRef } from 'react'
import { Icon, type IconName } from './Icon'

export interface MenuAction {
  icon: IconName
  label: string
  run: () => void
}

interface Props {
  /** The bubble, the chevron, or a zero-size rect at the pointer. */
  anchor: DOMRect
  /** Right-aligned for your own messages, like the bubble. */
  side: 'in' | 'out'
  actions: MenuAction[]
  onClose: () => void
}

const GAP = 6
const EDGE = 8

/** A small popup menu for one message, kept inside the viewport. */
export function MessageMenu({ anchor, side, actions, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  // Place it below the anchor, above when there's no room, or over its middle
  // for a bubble taller than the screen. Written straight to the style so the
  // first paint is already in place.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { offsetWidth: w, offsetHeight: h } = el
    const vw = innerWidth
    const vh = innerHeight
    const point = anchor.width === 0 && anchor.height === 0
    let x = point ? anchor.left : side === 'out' ? anchor.right - w : anchor.left
    let y = anchor.bottom + GAP
    if (y + h > vh - EDGE) y = anchor.top - h - GAP
    if (y < EDGE) y = Math.min(vh - h - EDGE, Math.max(EDGE, anchor.top + anchor.height / 2 - h / 2))
    if (point && x + w > vw - EDGE) x = anchor.left - w
    x = Math.min(vw - w - EDGE, Math.max(EDGE, x))
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
    el.style.transformOrigin = y < anchor.top ? 'bottom' : 'top'
    el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }, [anchor, side])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      const items = [...(ref.current?.querySelectorAll('button') ?? [])]
      const i = items.indexOf(document.activeElement as HTMLButtonElement)
      const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    }
    // The list scrolling under it would leave the menu pointing at nothing.
    const onScroll = (e: Event) => !ref.current?.contains(e.target as Node) && onClose()
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('scroll', onScroll, true)
    addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('scroll', onScroll, true)
      removeEventListener('resize', onClose)
    }
  }, [onClose])

  return (
    <div
      className="msg-menu-layer"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      onContextMenu={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div ref={ref} className="msg-menu" role="menu" aria-label="Menu pesan">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            role="menuitem"
            className="msg-menu__item"
            onClick={() => {
              onClose()
              a.run()
            }}
          >
            <Icon name={a.icon} size={19} />
            {a.label}
          </button>
        ))}
      </div>
    </div>
  )
}
