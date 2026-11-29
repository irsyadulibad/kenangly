import { useEffect, useRef, useState } from 'react'
import { timeZoneOptions, useTimeZone } from '../lib/timezone'
import { Icon } from './Icon'

interface Props {
  me: string
  participants: string[]
  onChangeMe: (name: string) => void
  names: Record<string, string>
  nameOf: (original: string) => string
  onChangeName: (original: string, display: string) => void
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <fieldset className="segmented">
      <legend>{label}</legend>
      <div className="segmented__options">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            className={o.value === value ? 'is-active' : ''}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export function SettingsMenu({ me, participants, onChangeMe, names, nameOf, onChangeName }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { choice, setChoice } = useTimeZone()

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // "Perangkat (WIB)" is too long for a segment; the detected zone goes in the hint.
  const deviceOption = timeZoneOptions.find((o) => o.value === 'device')
  const tzOptions = timeZoneOptions.map((o) => ({
    value: o.value,
    label: o.value === 'device' ? 'Perangkat' : o.label.split(' ')[0],
  }))

  return (
    <div className="settings" ref={ref}>
      <button
        type="button"
        className="icon-button"
        aria-label="Pengaturan tampilan"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="tune" size={20} />
      </button>

      {open && (
        <div className="settings__panel" role="dialog" aria-label="Pengaturan tampilan">
          <Segmented
            label="Lihat sebagai"
            value={me}
            options={participants.map((p) => ({ value: p, label: nameOf(p) }))}
            onChange={onChangeMe}
          />
          <Segmented label="Zona waktu" value={choice} options={tzOptions} onChange={setChoice} />
          {choice === 'device' && deviceOption && <p className="settings__hint">{deviceOption.label}</p>}

          <fieldset className="segmented">
            <legend>Nama tampilan</legend>
            <div className="name-fields">
              {participants.map((p) => (
                <label key={p} className="name-field">
                  <span>{p}</span>
                  <input
                    type="text"
                    value={names[p] ?? ''}
                    placeholder={p}
                    maxLength={30}
                    autoComplete="off"
                    onChange={(e) => onChangeName(p, e.target.value)}
                  />
                </label>
              ))}
            </div>
            <p className="settings__hint">Kosongkan untuk memakai nama asli dari ekspor.</p>
          </fieldset>
        </div>
      )}
    </div>
  )
}
