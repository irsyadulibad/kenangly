import { useSyncExternalStore } from 'react'
import type { Message } from './types'

// Starred messages live in this browser only: the database is read-only, and
// a star is a personal bookmark. Each entry keeps a copy of the message so the
// starred list renders without asking the server for every one.

const KEY = 'personal-chat:starred'

export interface StarredEntry {
  m: Message
  /** When it was starred (ISO). */
  at: string
}

const EMPTY: StarredEntry[] = []
let cache: StarredEntry[] | null = null
const listeners = new Set<() => void>()

function read(): StarredEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(parsed)) return EMPTY
    return parsed.filter((e) => e && typeof e.at === 'string' && Number.isInteger(e.m?.seq))
  } catch {
    return EMPTY
  }
}

const snapshot = () => (cache ??= read())

function write(next: StarredEntry[]) {
  cache = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Storage full or blocked: the stars still hold for this visit.
  }
  for (const l of listeners) l()
}

function onStorage(e: StorageEvent) {
  if (e.key !== KEY) return
  cache = null
  for (const l of listeners) l()
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

/** All starred messages, most recently starred first. Updates across tabs. */
export function useStarred(): StarredEntry[] {
  return useSyncExternalStore(subscribe, snapshot)
}

/** Stars or unstars messages (an album is starred as a whole). */
export function setStarred(ms: Message[], on: boolean) {
  const seqs = new Set(ms.map((m) => m.seq))
  const rest = snapshot().filter((e) => !seqs.has(e.m.seq))
  if (!on) return write(rest)
  const at = new Date().toISOString()
  write([...ms.map((m) => ({ m, at })), ...rest])
}

/** Puts removed entries back where they were (undo). */
export function restoreStarred(entries: StarredEntry[]) {
  const seqs = new Set(entries.map((e) => e.m.seq))
  const merged = [...entries, ...snapshot().filter((e) => !seqs.has(e.m.seq))]
  write(merged.sort((a, b) => b.at.localeCompare(a.at)))
}
