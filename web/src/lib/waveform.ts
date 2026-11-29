// Waveform bars for voice notes, computed in the browser from the audio file.
// Results are cached in memory and in localStorage (a few hundred bytes each),
// so each note is decoded at most once per device.

export const BARS = 40
const STORE = 'personal-chat:wave:'
const MAX_PARALLEL = 2

const memory = new Map<string, number[]>()
const pending = new Map<string, Promise<number[] | null>>()
let running = 0
const queue: (() => void)[] = []

let ctx: OfflineAudioContext | null = null
const decoder = () => (ctx ??= new OfflineAudioContext(1, 1, 44_100))

function readStored(key: string): number[] | null {
  try {
    const raw = localStorage.getItem(STORE + key)
    if (!raw) return null
    const bars = raw.split(',').map(Number)
    return bars.length === BARS && bars.every(Number.isFinite) ? bars : null
  } catch {
    return null
  }
}

function store(key: string, bars: number[]) {
  try {
    localStorage.setItem(STORE + key, bars.map((b) => b.toFixed(2)).join(','))
  } catch {
    // Storage full or blocked: the memory cache still works for this visit.
  }
}

/** RMS per bucket, normalised to the loudest bucket and eased so quiet speech still shows. */
function peaks(buf: AudioBuffer): number[] {
  const data = buf.getChannelData(0)
  const size = Math.max(1, Math.floor(data.length / BARS))
  const out: number[] = []
  for (let b = 0; b < BARS; b++) {
    let sum = 0
    const start = b * size
    const end = Math.min(data.length, start + size)
    for (let i = start; i < end; i++) sum += data[i] * data[i]
    out.push(Math.sqrt(sum / Math.max(1, end - start)))
  }
  const max = Math.max(...out) || 1
  return out.map((v) => Math.max(0.08, Math.sqrt(v / max)))
}

async function decode(src: string): Promise<number[] | null> {
  try {
    const bytes = await fetch(src).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    return peaks(await decoder().decodeAudioData(bytes))
  } catch {
    // Some browsers can't decode Ogg/Opus; the caller falls back to a placeholder.
    return null
  }
}

function limited<T>(job: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      running++
      job()
        .then(resolve, reject)
        .finally(() => {
          running--
          queue.shift()?.()
        })
    }
    if (running < MAX_PARALLEL) run()
    else queue.push(run)
  })
}

/** Cached bars for src, if already known (no network). */
export function cachedWaveform(src: string): number[] | null {
  const hit = memory.get(src) ?? readStored(src)
  if (hit) memory.set(src, hit)
  return hit ?? null
}

/** Decodes src (once) and returns its bars, or null when the browser can't decode it. */
export function loadWaveform(src: string): Promise<number[] | null> {
  const hit = cachedWaveform(src)
  if (hit) return Promise.resolve(hit)
  let p = pending.get(src)
  if (!p) {
    p = limited(() => decode(src)).then((bars) => {
      pending.delete(src)
      if (bars) {
        memory.set(src, bars)
        store(src, bars)
      }
      return bars
    })
    pending.set(src, p)
  }
  return p
}

/** Stable pseudo-waveform from the URL, used until (or instead of) real bars. */
export function placeholderWaveform(src: string): number[] {
  let h = 2166136261
  for (let i = 0; i < src.length; i++) h = Math.imul(h ^ src.charCodeAt(i), 16777619)
  return Array.from({ length: BARS }, (_, i) => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ i
    const r = ((h >>> 0) % 1000) / 1000
    // Speech-like: louder in the middle, never flat.
    const env = Math.sin(((i + 0.5) / BARS) * Math.PI) * 0.6 + 0.4
    return Math.max(0.12, Math.min(1, env * (0.35 + r * 0.65)))
  })
}
