import { useEffect, useRef, useState } from 'react'
import { useDesktop } from '../lib/desktop'
import { nowIso } from '../lib/format'
import { timeZoneOptions, useTimeZone, type TimeZoneChoice } from '../lib/timezone'
import { Icon } from './Icon'

interface Props {
  me: string
  participants: string[]
  onChangeMe: (name: string) => void
  names: Record<string, string>
  nameOf: (original: string) => string
  onChangeName: (original: string, display: string) => void
  /** Shown as "Kunci sekarang" when a PIN lock is on. */
  onLock?: () => void
}

const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone

/** Title and detail line for each zone row. */
const zoneText: Record<TimeZoneChoice, { title: string; sub: string }> = {
  device: { title: 'Ikuti perangkat', sub: `${timeZoneOptions[0].label.replace(/^Perangkat \((.*)\)$/, '$1')} · otomatis` },
  'Asia/Jakarta': { title: 'WIB', sub: 'GMT+7 · Jakarta' },
  'Asia/Makassar': { title: 'WITA', sub: 'GMT+8 · Makassar' },
  'Asia/Jayapura': { title: 'WIT', sub: 'GMT+9 · Jayapura' },
}

const clock = (iso: string, choice: TimeZoneChoice) =>
  new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: choice === 'device' ? deviceZone : choice,
  }).format(new Date(iso))

const initial = (name: string) => name.trim().charAt(0).toUpperCase() || '?'

export function SettingsMenu({ me, participants, onChangeMe, names, nameOf, onChangeName, onLock }: Props) {
  const [open, setOpen] = useState(false)
  // Clock previews use the time the panel was opened.
  const [now, setNow] = useState(nowIso)
  const ref = useRef<HTMLDivElement>(null)
  const { choice, setChoice } = useTimeZone()
  const desktop = useDesktop()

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

  const toggle = () => {
    if (!open) setNow(nowIso())
    setOpen(!open)
  }

  const tone = (p: string) => `series-${participants.indexOf(p) + 1}`

  return (
    <div className="settings" ref={ref}>
      <button
        type="button"
        className="icon-button"
        aria-label="Pengaturan tampilan"
        aria-expanded={open}
        onClick={toggle}
      >
        <Icon name="tune" size={20} />
      </button>

      {open && (
        <div className="settings__panel" role="dialog" aria-label="Pengaturan tampilan">
          <header className="settings__head">
            <strong>Pengaturan</strong>
            <small>Tersimpan di perangkat ini</small>
          </header>

          <section className="settings__section">
            <h3 className="settings__label">Lihat sebagai</h3>
            <div className="settings__people" role="radiogroup" aria-label="Lihat sebagai">
              {participants.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={p === me}
                  className={`settings__person${p === me ? ' is-active' : ''}`}
                  onClick={() => onChangeMe(p)}
                >
                  <span className={`settings__avatar ${tone(p)}`}>{initial(nameOf(p))}</span>
                  <span className="settings__person-name">{nameOf(p)}</span>
                  <span className="settings__check" aria-hidden="true" />
                </button>
              ))}
            </div>
            <p className="settings__hint">Pesan orang yang dipilih tampil di kanan, seperti pesanmu sendiri.</p>
          </section>

          <section className="settings__section">
            <h3 className="settings__label">Zona waktu</h3>
            <div className="settings__zones" role="radiogroup" aria-label="Zona waktu">
              {timeZoneOptions.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={o.value === choice}
                  className={`settings__zone${o.value === choice ? ' is-active' : ''}`}
                  onClick={() => setChoice(o.value)}
                >
                  <span className="settings__radio" aria-hidden="true" />
                  <span className="settings__zone-text">
                    <strong>{zoneText[o.value].title}</strong>
                    <small>{zoneText[o.value].sub}</small>
                  </span>
                  <time className="settings__clock">{clock(now, o.value)}</time>
                </button>
              ))}
            </div>
          </section>

          <section className="settings__section">
            <h3 className="settings__label">Nama tampilan</h3>
            <div className="settings__names">
              {participants.map((p) => (
                <label key={p} className="settings__name">
                  <span className={`settings__avatar ${tone(p)}`} aria-hidden="true">
                    {initial(nameOf(p))}
                  </span>
                  <span className="settings__name-field">
                    <small>Nama asli: {p}</small>
                    <input
                      type="text"
                      value={names[p] ?? ''}
                      placeholder={p}
                      maxLength={30}
                      autoComplete="off"
                      onChange={(e) => onChangeName(p, e.target.value)}
                    />
                  </span>
                  {names[p] && (
                    <button
                      type="button"
                      className="settings__reset"
                      aria-label={`Kembalikan nama ${p}`}
                      title="Pakai nama asli"
                      onClick={(e) => {
                        e.preventDefault()
                        onChangeName(p, '')
                      }}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </label>
              ))}
            </div>
          </section>

          {desktop && (
            <section className="settings__section settings__section--actions">
              <h3 className="settings__label">Aplikasi desktop</h3>
              <button
                type="button"
                className="settings__lock"
                onClick={() => {
                  setOpen(false)
                  desktop.openShare()
                }}
              >
                <Icon name="phone" size={18} />
                <span>
                  Buka dari HP
                  <small>{desktop.state.share.on ? `Aktif · port ${desktop.state.share.port}` : desktop.state.hasPin ? 'Mati' : 'Mati · PIN belum dipasang'}</small>
                </span>
              </button>
              <button
                type="button"
                className="settings__lock"
                onClick={() => {
                  setOpen(false)
                  desktop.openUpdate()
                }}
              >
                <Icon name="refresh" size={18} />
                <span>
                  Perbarui chat
                  <small>Impor hasil ekspor yang lebih baru</small>
                </span>
              </button>
            </section>
          )}

          {onLock && (
            <section className="settings__section">
              <button
                type="button"
                className="settings__lock"
                onClick={() => {
                  setOpen(false)
                  onLock()
                }}
              >
                <Icon name="lock" size={18} />
                <span>
                  Kunci sekarang
                  <small>PIN diminta lagi untuk membuka</small>
                </span>
              </button>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
