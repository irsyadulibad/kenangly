import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { Icon } from './Icon'

interface Props {
  /** PIN length when numeric (keypad, auto-submit); 0 for a text PIN. */
  digits: number
  /** Seconds logins are still blocked for, from the status check. */
  retryAfter?: number
  onUnlocked: () => void
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const
const SHAKE_MS = 420
const FADE_MS = 260

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** Full-screen PIN entry, like a phone's app lock. */
export function LockScreen({ digits, retryAfter = 0, onUnlocked }: Props) {
  const [pin, setPinState] = useState('')
  // Keys can arrive faster than renders; the ref always holds the latest PIN.
  const pinRef = useRef('')
  const setPin = useCallback((v: string) => {
    pinRef.current = v
    setPinState(v)
  }, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shake, setShake] = useState(false)
  const [leaving, setLeaving] = useState(false)
  // Unix ms until which logins are blocked.
  const [blockedUntil, setBlockedUntil] = useState(() => (retryAfter > 0 ? Date.now() + retryAfter * 1000 : 0))
  const [now, setNow] = useState(() => Date.now())
  const input = useRef<HTMLInputElement>(null)

  const wait = Math.max(0, Math.ceil((blockedUntil - now) / 1000))
  const blocked = wait > 0

  useEffect(() => {
    if (!blockedUntil) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [blockedUntil])

  const submit = useCallback(
    async (value: string) => {
      if (busy || blocked || !value) return
      setBusy(true)
      try {
        const res = await api.login(value)
        if (res.ok) {
          setError(null)
          setLeaving(true)
          setTimeout(onUnlocked, FADE_MS)
          return
        }
        setPin('')
        setShake(true)
        navigator.vibrate?.([30, 40, 30])
        setTimeout(() => setShake(false), SHAKE_MS)
        if (res.retryAfter) {
          setBlockedUntil(Date.now() + res.retryAfter * 1000)
          setNow(Date.now())
          setError('Terlalu banyak percobaan salah.')
        } else if (res.attemptsLeft != null) {
          setError(res.attemptsLeft > 0 ? `PIN salah · sisa ${res.attemptsLeft} percobaan` : 'PIN salah')
        } else {
          setError(res.error === 'wrong pin' ? 'PIN salah' : `Gagal membuka: ${res.error}`)
        }
      } catch {
        setError('Server tidak bisa dihubungi. Coba lagi.')
        setPin('')
      } finally {
        setBusy(false)
      }
    },
    [busy, blocked, onUnlocked, setPin],
  )

  const press = useCallback(
    (key: string) => {
      if (busy || blocked || leaving) return
      const cur = pinRef.current
      if (key === 'del') return setPin(cur.slice(0, -1))
      if (cur.length >= digits) return
      const next = cur + key
      setError(null)
      setPin(next)
      if (next.length === digits) void submit(next)
    },
    [busy, blocked, leaving, digits, setPin, submit],
  )

  // Physical keyboard for the keypad.
  useEffect(() => {
    if (!digits) return
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') press('del')
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [digits, press])

  useEffect(() => {
    if (!digits && !blocked) input.current?.focus()
  }, [digits, blocked])

  return (
    <div className={`lock${leaving ? ' is-leaving' : ''}`} role="dialog" aria-modal="true" aria-label="Aplikasi terkunci">
      <div className="lock__glow" aria-hidden="true" />
      <div className="lock__body">
        <span className="lock__icon" aria-hidden="true">
          <Icon name="lock" size={30} />
        </span>
        <h1 className="lock__title">Arsip chat terkunci</h1>
        <p className="lock__sub">{digits ? `Masukkan PIN ${digits} digit` : 'Masukkan PIN untuk membuka'}</p>

        {digits ? (
          <div className={`lock__dots${shake ? ' is-shaking' : ''}`} aria-hidden="true">
            {Array.from({ length: digits }, (_, i) => (
              <span key={i} className={i < pin.length ? 'is-filled' : ''} />
            ))}
          </div>
        ) : (
          <form
            className={`lock__form${shake ? ' is-shaking' : ''}`}
            onSubmit={(e) => {
              e.preventDefault()
              void submit(pin)
            }}
          >
            <input
              ref={input}
              type="password"
              value={pin}
              autoComplete="current-password"
              aria-label="PIN"
              disabled={blocked || busy}
              onChange={(e) => {
                setPin(e.target.value)
                setError(null)
              }}
            />
            <button type="submit" aria-label="Buka" disabled={!pin || blocked || busy}>
              <Icon name="chevronRight" size={22} />
            </button>
          </form>
        )}

        <p className="lock__status" role="status" aria-live="polite">
          {blocked ? `${error ?? 'Terlalu banyak percobaan salah.'} Coba lagi dalam ${mmss(wait)}` : (error ?? '')}
        </p>

        {digits > 0 && (
          <div className="lock__pad" role="group" aria-label="Tombol PIN">
            {KEYS.map((k, i) =>
              k === '' ? (
                <span key={i} />
              ) : (
                <button
                  key={k}
                  type="button"
                  className={`lock__key${k === 'del' ? ' lock__key--del' : ''}`}
                  aria-label={k === 'del' ? 'Hapus' : k}
                  disabled={blocked || busy || (k === 'del' && !pin)}
                  onClick={() => press(k)}
                >
                  {k === 'del' ? <Icon name="backspace" size={24} /> : k}
                </button>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  )
}
