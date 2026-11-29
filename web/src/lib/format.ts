// sentAt is UTC (RFC 3339). Everything shown to the user is formatted in the
// timezone picked in the header; see lib/timezone.tsx.

export const parseSentAt = (s: string) => new Date(s)

/** Minutes between two sentAt values (timezone independent). */
export function minutesBetween(a: string, b: string): number {
  return Math.abs(parseSentAt(b).getTime() - parseSentAt(a).getTime()) / 60_000
}

export interface Formatters {
  /** "YYYY-MM-DD" of the calendar day in the selected timezone. */
  dayKey: (sentAt: string) => string
  /** "21.17" */
  time: (sentAt: string) => string
  /** "Hari ini", "Kemarin" or "Senin, 24 November 2026" */
  dayLabel: (sentAt: string) => string
  /** Compact date for lists: "21.17" today, "Kemarin", else "24/11/26" */
  listDate: (sentAt: string) => string
}

/** timeZone undefined → the device's timezone. */
export function makeFormatters(timeZone: string | undefined): Formatters {
  const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const timeFmt = new Intl.DateTimeFormat('id-ID', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const dateFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

  const shortFmt = new Intl.DateTimeFormat('id-ID', { timeZone, day: '2-digit', month: '2-digit', year: '2-digit' })

  const keyOf = (d: Date) => keyFmt.format(d)
  const dayKey = (sentAt: string) => keyOf(parseSentAt(sentAt))
  const relativeDay = (sentAt: string) => {
    const key = dayKey(sentAt)
    const now = new Date()
    if (key === keyOf(now)) return 'today'
    if (key === keyOf(new Date(now.getTime() - 86_400_000))) return 'yesterday'
    return null
  }
  const time = (sentAt: string) => timeFmt.format(parseSentAt(sentAt))

  return {
    dayKey,
    time,
    dayLabel: (sentAt) => {
      const rel = relativeDay(sentAt)
      if (rel === 'today') return 'Hari ini'
      if (rel === 'yesterday') return 'Kemarin'
      return dateFmt.format(parseSentAt(sentAt))
    },
    listDate: (sentAt) => {
      const rel = relativeDay(sentAt)
      if (rel === 'today') return time(sentAt)
      if (rel === 'yesterday') return 'Kemarin'
      return shortFmt.format(parseSentAt(sentAt))
    },
  }
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const pictographic = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u

/** True for short emoji-only messages, which are shown large without a bubble. */
export function isJumboEmoji(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > 40) return false
  const graphemes = [...segmenter.segment(trimmed)].map((s) => s.segment).filter((g) => g.trim())
  return graphemes.length > 0 && graphemes.length <= 3 && graphemes.every((g) => pictographic.test(g))
}

export function formatBytes(n: number | null): string {
  if (n == null) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 ** 2).toFixed(1)} MB`
}
