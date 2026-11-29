import { useMemo, useState, type ReactNode } from 'react'
import { makeFormatters } from '../lib/format'
import { loadChoice, STORAGE_KEY, TimeZoneContext, type TimeZoneChoice, type TimeZoneState } from '../lib/timezone'

export function TimeZoneProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<TimeZoneChoice>(loadChoice)

  const value = useMemo<TimeZoneState>(
    () => ({
      choice,
      setChoice: (c) => {
        localStorage.setItem(STORAGE_KEY, c)
        setChoiceState(c)
      },
      fmt: makeFormatters(choice === 'device' ? undefined : choice),
    }),
    [choice],
  )

  return <TimeZoneContext value={value}>{children}</TimeZoneContext>
}
