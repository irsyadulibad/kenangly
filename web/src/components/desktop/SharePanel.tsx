import { useEffect, useState } from 'react'
import { desktop, type DesktopState } from '../../lib/desktop'
import { Icon } from '../Icon'
import { PinFields } from './PinFields'

interface Props {
  state: DesktopState
  onState: (s: DesktopState) => void
  onClose: () => void
}

/** The address phones are likeliest to reach: home WiFi first. */
const bestURL = (urls: string[]) => urls.find((u) => /\/\/(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))\./.test(u)) ?? urls[0]

/** Phone access and the PIN, in the desktop app. */
export function SharePanel({ state, onState, onClose }: Props) {
  const [port, setPort] = useState(String(state.share.port))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pinMode, setPinMode] = useState<'none' | 'change'>('none')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = async (fn: () => Promise<DesktopState>) => {
    setError(null)
    setBusy(true)
    try {
      onState(await fn())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const portNum = Number(port)
  const portOK = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535
  const url = state.share.on ? bestURL(state.share.urls) : undefined

  return (
    <div className="dpanel" role="dialog" aria-modal="true" aria-label="Buka dari HP" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dpanel__card">
        <header className="dpanel__head">
          <Icon name="phone" size={20} />
          <strong>Buka dari HP</strong>
          <button type="button" className="icon-button" aria-label="Tutup" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </header>

        {!state.hasPin ? (
          <section className="dpanel__section">
            <p className="dpanel__text">
              Pasang PIN dulu. Siapa pun di WiFi yang sama bisa mencoba membuka alamatnya, jadi arsip harus terkunci.
            </p>
            <PinFields submitLabel="Pasang PIN" onSubmit={(pin) => desktop.setPin(pin).then(onState)} />
          </section>
        ) : (
          <>
            <section className="dpanel__section">
              <label className="dpanel__switch">
                <span>
                  <strong>Bisa dibuka dari HP</strong>
                  <small>HP dan komputer ini harus di WiFi yang sama</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={state.share.on}
                  disabled={busy || (!state.share.on && !portOK)}
                  onChange={(e) => run(() => desktop.share(e.target.checked, portNum))}
                />
              </label>
              {!state.share.on && (
                <label className="dpanel__port">
                  <span>Port</span>
                  <input type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} />
                </label>
              )}
              {error && <p className="setup__error">{error}</p>}
            </section>

            {url && (
              <section className="dpanel__section dpanel__share">
                <img className="dpanel__qr" src={desktop.qrURL(url)} alt={`Kode QR untuk ${url}`} width={176} height={176} />
                <div>
                  <p className="dpanel__text">Pindai dengan kamera HP, atau ketik alamatnya di browser:</p>
                  <ul className="dpanel__urls">
                    {state.share.urls.map((u) => (
                      <li key={u}>
                        <code>{u}</code>
                      </li>
                    ))}
                  </ul>
                  <p className="dpanel__note">
                    Selama ini aktif, menutup jendela Kenangly tidak mematikannya; Kenangly menunggu di ikon tray. Windows mungkin menanyakan izin
                    firewall saat pertama kali.
                  </p>
                </div>
              </section>
            )}

            <section className="dpanel__section">
              {pinMode === 'none' ? (
                <div className="dpanel__pin">
                  <span>
                    <strong>PIN</strong>
                    <small>Diminta di komputer ini dan di HP</small>
                  </span>
                  <button type="button" className="setup__secondary" onClick={() => setPinMode('change')}>
                    Ganti
                  </button>
                  <button
                    type="button"
                    className="setup__secondary dpanel__danger"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('Hapus PIN? Arsip tidak terkunci lagi dan tidak bisa dibuka dari HP.')) void run(() => desktop.setPin(''))
                    }}
                  >
                    Hapus
                  </button>
                </div>
              ) : (
                <PinFields
                  submitLabel="Simpan PIN"
                  skipLabel="Batal"
                  onSubmit={async (pin) => {
                    if (pin) onState(await desktop.setPin(pin))
                    setPinMode('none')
                  }}
                />
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}
