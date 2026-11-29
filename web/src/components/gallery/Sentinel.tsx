import { useEffect, useRef } from 'react'

/** Calls onVisible when it scrolls near the viewport (infinite lists). */
export function Sentinel({ onVisible, label }: { onVisible: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && onVisible(), {
      rootMargin: '600px 0px',
    })
    io.observe(el)
    return () => io.disconnect()
  }, [onVisible])

  return (
    <div ref={ref} className="gallery__more">
      {label}
    </div>
  )
}
