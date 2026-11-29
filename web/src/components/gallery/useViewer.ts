import { useCallback, useEffect, useState } from 'react'

/**
 * Open/close state for the full-screen viewer, backed by a history entry so
 * the phone's back button closes the viewer rather than the page under it.
 * The value is whatever identifies the open item (an index or a seq).
 */
export function useViewer() {
  const [open, setOpen] = useState<number | null>(null)

  const show = useCallback((id: number) => {
    history.pushState({ ...history.state, inApp: true, viewer: true }, '', location.href)
    setOpen(id)
  }, [])

  const close = useCallback(() => {
    if (history.state?.viewer) history.back()
    else setOpen(null)
  }, [])

  useEffect(() => {
    const onPop = () => !history.state?.viewer && setOpen(null)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  return { open, setOpen, show, close }
}
