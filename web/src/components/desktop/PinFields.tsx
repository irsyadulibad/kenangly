import { useState } from 'react'

interface Props {
  submitLabel: string
  /** Offers to go on without a PIN (submits ''). */
  skipLabel?: string
  onSubmit: (pin: string) => Promise<void>
}

/** New PIN, typed twice. */
export function PinFields({ submitLabel, skipLabel, onSubmit }: Props) {
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async (value: string) => {
    setError(null)
    setBusy(true)
    try {
      await onSubmit(value)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const tooShort = [...pin].length < 4
  const mismatch = again !== '' && again !== pin

  return (
    <form
      className="pin-fields"
      onSubmit={(e) => {
        e.preventDefault()
        if (!tooShort && pin === again) void send(pin)
      }}
    >
      <label>
        <span>PIN baru</span>
        <input type="password" value={pin} autoComplete="new-password" maxLength={64} onChange={(e) => setPin(e.target.value)} />
        <small>4–64 karakter. Angka saja = tombol angka di layar kunci.</small>
      </label>
      <label>
        <span>Ulangi PIN</span>
        <input
          type="password"
          value={again}
          autoComplete="new-password"
          maxLength={64}
          aria-invalid={mismatch || undefined}
          onChange={(e) => setAgain(e.target.value)}
        />
        {mismatch && <small className="pin-fields__bad">PIN tidak sama</small>}
      </label>
      {error && <p className="setup__error">{error}</p>}
      <div className="setup__actions setup__actions--row">
        {skipLabel && (
          <button type="button" className="setup__secondary" disabled={busy} onClick={() => send('')}>
            {skipLabel}
          </button>
        )}
        <button type="submit" className="setup__primary" disabled={busy || tooShort || pin !== again}>
          {busy ? 'Menyimpan…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
