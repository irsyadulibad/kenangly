// Formatting for stats. Day and month keys are already in the viewer's zone,
// so they are formatted as UTC dates to avoid shifting them again.

const numFmt = new Intl.NumberFormat('id-ID')
const compactFmt = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 })
const dayFmt = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
const longDayFmt = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const monthFmt = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const monthShortFmt = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', month: 'short' })

const keyDate = (key: string) => new Date(key.length === 7 ? `${key}-01T00:00:00Z` : `${key}T00:00:00Z`)

/** 12345 → "12.345" */
export const num = (n: number) => numFmt.format(n)
/** 12345 → "12,3 rb" (axis ticks) */
export const compact = (n: number) => compactFmt.format(n)
/** "2025-03-09" → "9 Mar 2025" */
export const day = (key: string) => dayFmt.format(keyDate(key))
/** "2025-03-09" → "Minggu, 9 Maret 2025" */
export const longDay = (key: string) => longDayFmt.format(keyDate(key))
/** "2025-03" → "Maret 2025" */
export const month = (key: string) => monthFmt.format(keyDate(key))
/** "2025-03" → "Mar" */
export const monthShort = (key: string) => monthShortFmt.format(keyDate(key))

export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0)

/** 45 → "< 1 menit", 600 → "10 menit", 5400 → "1,5 jam" */
export function duration(sec: number): string {
  if (sec < 60) return '< 1 menit'
  if (sec < 3600) return `${Math.round(sec / 60)} menit`
  return `${(sec / 3600).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jam`
}

/** Rounds a chart maximum up to a clean value whose half is clean too (12 rb → 6 rb). */
export function niceMax(n: number): number {
  if (n <= 0) return 1
  const mag = 10 ** Math.floor(Math.log10(n))
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * mag >= n) ?? 10) * mag
}
