import { useEffect, useState } from 'react'
import { desktop, zones, type ImportJob, type Inspection, type Stage } from '../../lib/desktop'
import { Icon } from '../Icon'
import { ImportProgress } from './ImportProgress'
import { PinFields } from './PinFields'

interface Props {
  /** setup: the first run, ends with the PIN; update: load a newer export. */
  mode: 'setup' | 'update'
  dataDir: string
  onDone: () => void
  onCancel?: () => void
}

type Step = 'pick' | 'who' | 'media' | 'import' | 'pin'

const num = (n: number) => n.toLocaleString('id-ID')

const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const defaultZone = zones.some((z) => z.tz === deviceZone) ? deviceZone : 'Asia/Jakarta'

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

const initial = (name: string) => name.trim().charAt(0).toUpperCase() || '?'

/** The chosen export, with a way back to choose another. */
function FileChip({ path, sub, onChange }: { path: string; sub: string; onChange: () => void }) {
  return (
    <div className="filechip">
      <span className="filechip__icon" aria-hidden="true">
        <Icon name="file" size={18} />
      </span>
      <span className="filechip__text">
        <strong title={path}>{baseName(path)}</strong>
        <small>{sub}</small>
      </span>
      <button type="button" onClick={onChange}>
        Ganti
      </button>
    </div>
  )
}

/** A compact one-of-few choice: label on the left, pills on the right. */
function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string; title?: string }[]
  onChange: (v: string) => void
}) {
  return (
    <div className="seg-row">
      <span className="seg-row__label">{label}</span>
      <div className="seg-row__pills" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            title={o.title}
            className={value === o.value ? 'is-active' : ''}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Setting up the desktop app, or loading a newer export into it. */
export function DesktopSetup({ mode, dataDir, onDone, onCancel }: Props) {
  const [step, setStep] = useState<Step>('pick')
  const [insp, setInsp] = useState<Inspection | null>(null)
  const [exporter, setExporter] = useState('')
  const [me, setMe] = useState('')
  const [tz, setTz] = useState(defaultZone)
  const [otherTz, setOtherTz] = useState('')
  const [media, setMedia] = useState('')
  const [job, setJob] = useState<ImportJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [howto, setHowto] = useState(false)

  // Follow the import until it's done.
  useEffect(() => {
    if (step !== 'import') return
    let live = true
    const tick = () =>
      desktop
        .job()
        .then((j) => {
          if (!live) return
          setJob(j)
          if (!j.finished) timer = window.setTimeout(tick, 300)
        })
        .catch((e: Error) => live && setError(e.message))
    let timer = window.setTimeout(tick, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [step])

  const pick = async (kind: 'file' | 'folder') => {
    setError(null)
    setBusy(true)
    try {
      const path = await desktop.pick(kind)
      if (!path) return
      const i = await desktop.inspect(path)
      setInsp(i)
      if (i.kind === 'db') {
        setStep('media')
        return
      }
      const names = i.senders?.map((s) => s.name) ?? []
      const prev = i.previous
      const exp = prev && names.includes(prev.exporter) ? prev.exporter : (names[0] ?? '')
      setExporter(exp)
      setMe(prev && names.includes(prev.me) ? prev.me : exp)
      if (prev?.sourceTz) {
        if (zones.some((z) => z.tz === prev.sourceTz)) setTz(prev.sourceTz)
        else {
          setTz('other')
          setOtherTz(prev.sourceTz)
        }
      }
      setStep('who')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const pickMedia = async () => {
    const path = await desktop.pick('folder').catch((e: Error) => (setError(e.message), ''))
    if (path) setMedia(path)
  }

  const start = async () => {
    if (!insp) return
    setError(null)
    setBusy(true)
    try {
      const sourceTz = tz === 'other' ? otherTz.trim() : tz
      setJob(await desktop.startImport({ path: insp.path, exporter, me, sourceTz, media }))
      setStep('import')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const stages: Stage[] = insp?.kind === 'db' ? ['copy', 'link'] : insp?.kind === 'zip' ? ['unzip', 'import', 'link'] : ['import', 'link']

  return (
    <div className={`setup${step === 'pick' ? ' setup--welcome' : ''}`} role="dialog" aria-modal="true" aria-label={mode === 'setup' ? 'Persiapan Kenangly' : 'Perbarui chat'}>
      <div className="aurora" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      {onCancel && step !== 'import' && (
        <button type="button" className="icon-button setup__close" aria-label="Tutup" onClick={onCancel}>
          <Icon name="close" size={22} />
        </button>
      )}
      <div key={step} className="setup__card">
        {step === 'pick' && (
          <div className="welcome">
            <img className="welcome__mark" src="/favicon.svg" alt="" width={88} height={88} />
            <h1 className="welcome__word">{mode === 'setup' ? 'Kenangly' : 'Perbarui chat'}</h1>
            <p className="welcome__tag">{mode === 'setup' ? 'Setiap percakapan, tersimpan indah.' : 'Pilih ekspor yang lebih baru.'}</p>

            <button type="button" className={`welcome__drop${busy ? ' is-busy' : ''}`} disabled={busy} onClick={() => pick('file')}>
              <span className="welcome__drop-icon" aria-hidden="true">
                {busy ? <span className="welcome__spin" /> : <Icon name="file" size={22} />}
              </span>
              <span className="welcome__drop-text">
                <strong>{busy ? 'Membaca ekspor…' : 'Pilih ekspor WhatsApp'}</strong>
                <small>File .zip dari &ldquo;Ekspor chat&rdquo;</small>
              </span>
              <Icon name="chevronRight" size={20} />
            </button>

            <div className="welcome__links">
              <button type="button" disabled={busy} onClick={() => pick('folder')}>
                Pilih folder
              </button>
              <span aria-hidden="true">·</span>
              <button type="button" aria-expanded={howto} onClick={() => setHowto(!howto)}>
                Cara ekspor
              </button>
            </div>

            {howto && (
              <ol className="welcome__howto" aria-label="Cara ekspor dari HP">
                <li>
                  <span>
                    <b>⋮</b> Lainnya
                  </span>
                </li>
                <li>
                  <span>Ekspor chat</span>
                </li>
                <li>
                  <span>Sertakan media</span>
                </li>
              </ol>
            )}

            {error && <p className="setup__error">{error}</p>}
            <p className="welcome__foot" title={dataDir}>
              <Icon name="lock" size={13} />
              Tersimpan hanya di perangkat ini
            </p>
          </div>
        )}

        {step === 'who' && insp?.senders && (
          <div className="choose">
            <FileChip path={insp.path} sub={`${num(insp.total ?? 0)} pesan · ${insp.senders.length} orang`} onChange={() => setStep('pick')} />

            <h1 className="choose__q">Kamu yang mana?</h1>
            <div className="choose__people" role="radiogroup" aria-label="Kamu yang mana?">
              {insp.senders.slice(0, 8).map((s, i) => (
                <button
                  key={s.name}
                  type="button"
                  role="radio"
                  aria-checked={me === s.name}
                  className={`person${me === s.name ? ' is-active' : ''}`}
                  onClick={() => setMe(s.name)}
                >
                  <span className={`person__avatar series-${(i % 2) + 1}`}>{initial(s.name)}</span>
                  <strong>{s.name}</strong>
                  <small>{num(s.count)} pesan</small>
                  <span className="person__check" aria-hidden="true">
                    <Icon name="check" size={14} />
                  </span>
                </button>
              ))}
            </div>

            <div className="choose__rows">
              <Segmented
                label="Diekspor dari HP"
                value={exporter}
                options={insp.senders.slice(0, 4).map((s) => ({ value: s.name, label: s.name }))}
                onChange={setExporter}
              />
              <Segmented
                label="Zona waktu HP"
                value={tz}
                options={[...zones.map((z) => ({ value: z.tz as string, label: z.label, title: z.sub })), { value: 'other', label: 'Lain' }]}
                onChange={setTz}
              />
              {tz === 'other' && (
                <input
                  className="setup__input"
                  type="text"
                  value={otherTz}
                  placeholder="Asia/Singapore"
                  aria-label="Zona waktu"
                  onChange={(e) => setOtherTz(e.target.value)}
                />
              )}
            </div>

            {error && <p className="setup__error">{error}</p>}
            <button type="button" className="choose__go" disabled={busy || (tz === 'other' && !otherTz.trim())} onClick={start}>
              Impor chat
              <Icon name="chevronRight" size={20} />
            </button>
          </div>
        )}

        {step === 'media' && insp && (
          <div className="choose">
            <FileChip path={insp.path} sub="Database Kenangly" onChange={() => setStep('pick')} />
            <h1 className="choose__q">Folder medianya?</h1>
            <p className="choose__sub">Foto, video dan voice note ikut tampil.</p>
            <button type="button" className={`welcome__drop${media ? ' is-set' : ''}`} onClick={pickMedia}>
              <span className="welcome__drop-icon" aria-hidden="true">
                <Icon name={media ? 'check' : 'folder'} size={22} />
              </span>
              <span className="welcome__drop-text">
                <strong>{media ? baseName(media) : 'Pilih folder media'}</strong>
                <small>{media || 'Opsional'}</small>
              </span>
              <Icon name="chevronRight" size={20} />
            </button>
            {error && <p className="setup__error">{error}</p>}
            <button type="button" className="choose__go" disabled={busy} onClick={start}>
              {media ? 'Impor chat' : 'Lanjut tanpa media'}
              <Icon name="chevronRight" size={20} />
            </button>
          </div>
        )}

        {step === 'import' && (
          <ImportProgress job={job} stages={stages}>
            {job?.finished && (
              <div className="setup__actions imp__actions">
                {job.error ? (
                  <button type="button" className="setup__primary" onClick={() => setStep('pick')}>
                    Coba lagi
                  </button>
                ) : mode === 'setup' ? (
                  <button type="button" className="setup__primary" onClick={() => setStep('pin')}>
                    Lanjut
                    <Icon name="chevronRight" size={18} />
                  </button>
                ) : (
                  <button type="button" className="setup__primary" onClick={onDone}>
                    Buka arsip
                    <Icon name="chevronRight" size={18} />
                  </button>
                )}
              </div>
            )}
          </ImportProgress>
        )}

        {step === 'pin' && (
          <>
            <span className="lock__icon setup__logo" aria-hidden="true">
              <Icon name="lock" size={28} />
            </span>
            <h1 className="setup__title">Kunci dengan PIN?</h1>
            <p className="setup__lead">
              Supaya orang lain yang memakai komputer ini tidak bisa membukanya. PIN juga wajib kalau nanti arsipnya mau dibuka dari HP.
            </p>
            <PinFields
              submitLabel="Simpan & buka arsip"
              skipLabel="Lewati dulu"
              onSubmit={async (pin) => {
                await desktop.finish(pin)
                onDone()
              }}
            />
          </>
        )}

        {error && step === 'pin' && <p className="setup__error">{error}</p>}
      </div>
    </div>
  )
}
