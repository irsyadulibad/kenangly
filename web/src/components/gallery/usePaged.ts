import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import type { GalleryKind, Message } from '../../lib/types'

/** Pages through one gallery kind, newest first. */
export function usePaged(kind: GalleryKind) {
  const [items, setItems] = useState<Message[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [next, setNext] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api
      .gallery(kind)
      .then((p) => {
        if (!live) return
        setItems(p.messages)
        setTotal(p.total)
        setNext(p.nextBefore)
      })
      .catch((e: Error) => live && setError(e.message))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [kind])

  const loadMore = useCallback(() => {
    if (loading || next == null) return
    setLoading(true)
    api
      .gallery(kind, next)
      .then((p) => {
        setItems((prev) => [...prev, ...p.messages])
        setNext(p.nextBefore)
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [kind, loading, next])

  return { items, total, hasMore: next != null, loading, error, loadMore }
}
