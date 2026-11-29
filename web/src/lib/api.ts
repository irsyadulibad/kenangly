import type { Health, MessagePage } from './types'

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path)
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? `${res.status} ${res.statusText}`)
  }
  return res.json()
}

export const api = {
  health: () => get<Health>('/api/health'),

  messages: (cursor?: { before?: number; after?: number }, limit = 100) => {
    const q = new URLSearchParams({ limit: String(limit) })
    if (cursor?.before != null) q.set('before', String(cursor.before))
    if (cursor?.after != null) q.set('after', String(cursor.after))
    return get<MessagePage>(`/api/messages?${q}`)
  },

  mediaUrl: (attachmentId: number) => `/media/${attachmentId}`,
}
