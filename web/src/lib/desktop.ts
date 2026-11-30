import { createContext, useContext } from 'react'

// The desktop app (Wails) answers /api/desktop/* for setup and settings.
// Anywhere else (the server, a browser on the phone) those don't exist.

export interface ShareState {
  on: boolean
  port: number
  /** http addresses phones can open, one per network. */
  urls: string[]
}

export interface DesktopState {
  configured: boolean
  dataDir: string
  version: string
  hasPin: boolean
  share: ShareState
  job?: ImportJob
}

export type Stage = 'copy' | 'unzip' | 'import' | 'link'

export interface ImportJob {
  /** Running now. */
  stage?: Stage
  /** Unzip progress in bytes. */
  done: number
  total: number
  steps: { stage: Stage; n: number; missing?: number; tookMs: number }[]
  finished: boolean
  error?: string
}

export interface Inspection {
  kind: 'zip' | 'dir' | 'txt' | 'db'
  path: string
  hasMedia: boolean
  senders?: { name: string; count: number }[]
  total?: number
  previous?: { exporter: string; me: string; sourceTz: string }
}

export interface ImportRequest {
  path: string
  exporter?: string
  me?: string
  sourceTz?: string
  /** Media folder, for a chat.db. */
  media?: string
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/desktop/${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new Error(data?.error ?? `${res.status} ${res.statusText}`)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

/** The desktop app's state, or null when this isn't the desktop app. */
export async function desktopState(): Promise<DesktopState | null> {
  try {
    const res = await fetch('/api/desktop/state')
    if (!res.ok || !res.headers.get('Content-Type')?.includes('json')) return null
    const st = await res.json()
    return typeof st?.configured === 'boolean' ? st : null
  } catch {
    return null
  }
}

export const desktop = {
  state: () => call<DesktopState>('GET', 'state'),
  /** Opens the system's file dialog; '' when cancelled. */
  pick: (kind: 'file' | 'folder') => call<{ path: string }>('POST', 'pick', { kind }).then((r) => r.path),
  inspect: (path: string) => call<Inspection>('POST', 'inspect', { path }),
  startImport: (req: ImportRequest) => call<ImportJob>('POST', 'import', req),
  job: () => call<ImportJob>('GET', 'job'),
  /** Ends setup: saves it, with a PIN or none (''). */
  finish: (pin: string) => call<void>('POST', 'finish', { pin }),
  /** Sets the PIN; '' removes it. */
  setPin: (pin: string) => call<DesktopState>('POST', 'pin', { pin }),
  share: (on: boolean, port: number) => call<DesktopState>('POST', 'share', { on, port }),
  qrURL: (text: string) => `/api/desktop/qr?text=${encodeURIComponent(text)}`,
}

export interface DesktopContextValue {
  state: DesktopState
  setState: (s: DesktopState) => void
  /** Opens the screen for loading a newer export. */
  openUpdate: () => void
  /** Opens phone access (and PIN) settings. */
  openShare: () => void
}

/** Set inside the desktop app only. */
export const DesktopContext = createContext<DesktopContextValue | null>(null)

export const useDesktop = () => useContext(DesktopContext)

export const zones = [
  { tz: 'Asia/Jakarta', label: 'WIB', sub: 'Jakarta, Sumatra, Jawa, Kalimantan Barat & Tengah' },
  { tz: 'Asia/Makassar', label: 'WITA', sub: 'Bali, Nusa Tenggara, Sulawesi, Kalimantan Timur & Selatan' },
  { tz: 'Asia/Jayapura', label: 'WIT', sub: 'Maluku, Papua' },
] as const

export const stageLabel: Record<Stage, string> = {
  copy: 'Menyalin database',
  unzip: 'Membuka zip',
  import: 'Mengimpor pesan',
  link: 'Menautkan media',
}
