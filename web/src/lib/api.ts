import type { GalleryKind, GalleryPage, Health, Memory, MessagePage, MilestonesResult, SearchPage, SeekResult, Stats, StickerUse, Track, TrendResult, WordsResult } from './types'

/** Fired when the server says the session ended; the app shows the lock screen. */
export const LOCKED_EVENT = 'personal-chat:locked'

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal })
  if (res.status === 401) window.dispatchEvent(new Event(LOCKED_EVENT))
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? `${res.status} ${res.statusText}`)
  }
  return res.json()
}

export interface AuthStatus {
  enabled: boolean
  authenticated: boolean
  /** PIN length when it is all digits, else 0. */
  digits?: number
  lockAfterSec?: number
  /** Seconds until logins are allowed again after too many wrong PINs. */
  retryAfter?: number
}

export type LoginResult = { ok: true } | { ok: false; attemptsLeft?: number; retryAfter?: number; error: string }

export const api = {
  authStatus: () => get<AuthStatus>('/api/auth'),

  login: async (pin: string): Promise<LoginResult> => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    })
    if (res.ok) return { ok: true }
    const body = await res.json().catch(() => ({}))
    return { ok: false, error: body.error ?? res.statusText, attemptsLeft: body.attemptsLeft, retryAfter: body.retryAfter }
  },

  /** Ends the session now ("Kunci sekarang"). */
  logout: () => fetch('/api/auth/logout', { method: 'POST' }).then(() => undefined),

  health: () => get<Health>('/api/health'),

  /** Newest page, or older/newer than a seq, or a window centred on one. */
  messages: (cursor?: { before?: number; after?: number; around?: number }, limit = 100) => {
    const q = new URLSearchParams({ limit: String(limit) })
    for (const [k, v] of Object.entries(cursor ?? {})) if (v != null) q.set(k, String(v))
    return get<MessagePage>(`/api/messages?${q}`)
  },

  search: (text: string, opts: { sender?: string; before?: number; signal?: AbortSignal } = {}) => {
    const q = new URLSearchParams({ q: text })
    if (opts.sender) q.set('sender', opts.sender)
    if (opts.before != null) q.set('before', String(opts.before))
    return get<SearchPage>(`/api/search?${q}`, opts.signal)
  },

  /** First message at or after an instant (RFC 3339); the last one if past the end. */
  seek: (at: string) => get<SeekResult>(`/api/seek?${new URLSearchParams({ at })}`),

  /** offset: minutes east of UTC used for days, months and hours. */
  stats: (offset: number) => get<Stats>(`/api/stats?offset=${offset}`),

  gallery: (kind: GalleryKind, before?: number) => {
    const q = new URLSearchParams({ kind })
    if (before != null) q.set('before', String(before))
    return get<GalleryPage>(`/api/gallery?${q}`)
  },

  stickers: () => get<{ stickers: StickerUse[] }>('/api/stickers').then((r) => r.stickers),

  /** This date ("YYYY-MM-DD") in every earlier year that has messages. */
  memories: (date: string, offset: number) =>
    get<{ memories: Memory[] }>(`/api/memories?date=${date}&offset=${offset}`).then((r) => r.memories),

  /** One day, or a random day with messages when day is omitted. */
  memoryDay: (day: string | null, offset: number) =>
    get<Memory>(`/api/memories/day?${day ? `day=${day}` : 'random=1'}&offset=${offset}`),

  /** Notable moments, oldest first; offset as for stats. */
  milestones: (offset: number) => get<MilestonesResult>(`/api/milestones?offset=${offset}`),

  /** Most used and most characteristic words, overall and per person. */
  words: () => get<WordsResult>('/api/words'),

  /** Monthly use of up to five words; offset as for stats. */
  wordTrend: (words: string[], offset: number) => {
    const q = new URLSearchParams({ offset: String(offset) })
    for (const w of words) q.append('w', w)
    return get<TrendResult>(`/api/words/trend?${q}`)
  },

  mediaUrl: (attachmentId: number) => `/media/${attachmentId}`,

  /** Creative Commons background music for a mood or search text (via Openverse). */
  musicSearch: (q: string) => get<{ tracks: Track[] }>(`/api/music/search?${new URLSearchParams({ q })}`).then((r) => r.tracks),

  /** Same-origin stream of a track, so it can be recorded into the video. */
  musicUrl: (id: string) => `/api/music/${id}/audio`,
}
