import { createContext, useContext } from 'react'
import type { Formatters } from './format'

export type TimeZoneChoice = 'device' | 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura'

const zoneLabels: Record<string, string> = {
  'Asia/Jakarta': 'WIB',
  'Asia/Pontianak': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
}

export const timeZoneOptions: { value: TimeZoneChoice; label: string }[] = [
  { value: 'device', label: deviceLabel() },
  { value: 'Asia/Jakarta', label: 'WIB (GMT+7)' },
  { value: 'Asia/Makassar', label: 'WITA (GMT+8)' },
  { value: 'Asia/Jayapura', label: 'WIT (GMT+9)' },
]

function deviceLabel(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const short = zoneLabels[tz]
  if (short) return `Perangkat (${short})`
  const offset = new Intl.DateTimeFormat('en-US', { timeZoneName: 'shortOffset' })
    .formatToParts(new Date())
    .find((p) => p.type === 'timeZoneName')?.value
  return `Perangkat (${offset ?? tz})`
}

const fixedOffsets: Record<Exclude<TimeZoneChoice, 'device'>, number> = {
  'Asia/Jakarta': 7 * 60,
  'Asia/Makassar': 8 * 60,
  'Asia/Jayapura': 9 * 60,
}

/** Minutes east of UTC; Indonesian zones have no DST, so this is constant. */
export function offsetMinutes(choice: TimeZoneChoice): number {
  return choice === 'device' ? -new Date().getTimezoneOffset() : fixedOffsets[choice]
}

/** "WITA (GMT+8)", "Perangkat (WIB)", … */
export function choiceLabel(choice: TimeZoneChoice): string {
  return timeZoneOptions.find((o) => o.value === choice)?.label ?? choice
}

export const STORAGE_KEY = 'personal-chat:timezone'

export function loadChoice(): TimeZoneChoice {
  const saved = localStorage.getItem(STORAGE_KEY)
  return timeZoneOptions.some((o) => o.value === saved) ? (saved as TimeZoneChoice) : 'device'
}

export interface TimeZoneState {
  choice: TimeZoneChoice
  setChoice: (c: TimeZoneChoice) => void
  fmt: Formatters
}

export const TimeZoneContext = createContext<TimeZoneState | null>(null)

export function useTimeZone(): TimeZoneState {
  const ctx = useContext(TimeZoneContext)
  if (!ctx) throw new Error('useTimeZone must be used inside TimeZoneProvider')
  return ctx
}
