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
    <div className="setup" role="dialog" aria-modal="true" aria-label={mode === 'setup' ? 'Persiapan Kenangly' : 'Perbarui chat'}>
      <div className="lock__glow" aria-hidden="true" />
      {onCancel && step !== 'import' && (
        <button type="button" className="icon-button setup__close" aria-label="Tutup" onClick={onCancel}>
          <Icon name="close" size={22} />
        </button>
      )}
      <div key={step} className="setup__card">
        {step === 'pick' && (
          <>
            <span className="lock__icon setup__logo" aria-hidden="true">
              <Icon name="chat" size={32} />
            </span>
            <h1 className="setup__title">{mode === 'setup' ? 'Selamat datang di Kenangly' : 'Perbarui chat'}</h1>
            <p className="setup__lead">
              {mode === 'setup'
                ? 'Arsip chat WhatsApp kalian, tersimpan rapi di komputer ini. Mulai dari hasil ekspor chat-nya.'
                : 'Pilih hasil ekspor yang lebih baru. Media yang sudah ada tidak disalin ulang.'}
            </p>
            <ol className="setup__howto">
              <li>
                Di HP, buka chat-nya lalu ketuk <b>⋮ → Lainnya → Ekspor chat</b>
              </li>
              <li>
                Pilih <b>Sertakan media</b>, lalu kirim file .zip-nya ke komputer ini
              </li>
              <li>Pilih file itu di sini</li>
            </ol>
            <div className="setup__actions">
              <button type="button" className="setup__primary" disabled={busy} onClick={() => pick('file')}>
                <Icon name="file" size={18} />
                {busy ? 'Membaca…' : 'Pilih file ekspor'}
              </button>
              <button type="button" className="setup__secondary" disabled={busy} onClick={() => pick('folder')}>
                <Icon name="folder" size={18} />
                Pilih folder
              </button>
            </div>
            <p className="setup__hint">Bisa .zip, folder berisi .txt dan media, file .txt saja, atau chat.db dari Kenangly lain.</p>
          </>
        )}

        {step === 'who' && insp?.senders && (
          <>
            <h1 className="setup__title">Siapa saja di chat ini?</h1>
            <p className="setup__lead">
              {num(insp.total ?? 0)} pesan dari {insp.senders.length} orang · <span className="setup__file">{baseName(insp.path)}</span>
            </p>

            <fieldset className="setup__field">
              <legend>Kamu yang mana?</legend>
              <small>Pesanmu tampil di kanan, seperti di WhatsApp.</small>
              <div className="setup__choices">
                {insp.senders.slice(0, 8).map((s) => (
                  <label key={s.name} className={`setup__choice${me === s.name ? ' is-active' : ''}`}>
                    <input type="radio" name="me" checked={me === s.name} onChange={() => setMe(s.name)} />
                    <strong>{s.name}</strong>
                    <small>{num(s.count)} pesan</small>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="setup__field">
              <legend>Diekspor dari HP siapa?</legend>
              <small>Dipakai untuk pesan sistem seperti &ldquo;Kamu menghapus pesan ini&rdquo;.</small>
              <div className="setup__choices">
                {insp.senders.slice(0, 8).map((s) => (
                  <label key={s.name} className={`setup__choice${exporter === s.name ? ' is-active' : ''}`}>
                    <input type="radio" name="exporter" checked={exporter === s.name} onChange={() => setExporter(s.name)} />
                    <strong>{s.name}</strong>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="setup__field">
              <legend>Zona waktu HP itu</legend>
              <small>Jam di ekspor WhatsApp mengikuti zona waktu HP yang mengekspor.</small>
              <div className="setup__choices setup__choices--zones">
                {zones.map((z) => (
                  <label key={z.tz} className={`setup__choice${tz === z.tz ? ' is-active' : ''}`} title={z.sub}>
                    <input type="radio" name="tz" checked={tz === z.tz} onChange={() => setTz(z.tz)} />
                    <strong>{z.label}</strong>
                    <small>{z.tz}</small>
                  </label>
                ))}
                <label className={`setup__choice${tz === 'other' ? ' is-active' : ''}`}>
                  <input type="radio" name="tz" checked={tz === 'other'} onChange={() => setTz('other')} />
                  <strong>Lainnya</strong>
                  <small>di luar Indonesia</small>
                </label>
              </div>
              {tz === 'other' && (
                <input
                  className="setup__input"
                  type="text"
                  value={otherTz}
                  placeholder="contoh: Asia/Singapore"
                  aria-label="Zona waktu"
                  onChange={(e) => setOtherTz(e.target.value)}
                />
              )}
            </fieldset>

            <div className="setup__actions setup__actions--row">
              <button type="button" className="setup__secondary" onClick={() => setStep('pick')}>
                Kembali
              </button>
              <button type="button" className="setup__primary" disabled={busy || (tz === 'other' && !otherTz.trim())} onClick={start}>
                Impor chat
              </button>
            </div>
          </>
        )}

        {step === 'media' && insp && (
          <>
            <h1 className="setup__title">Folder medianya di mana?</h1>
            <p className="setup__lead">
              <span className="setup__file">{baseName(insp.path)}</span> berisi pesan saja. Pilih folder foto, video dan voice note-nya supaya ikut
              tampil.
            </p>
            <button type="button" className="setup__pathpick" onClick={pickMedia}>
              <Icon name="folder" size={18} />
              <span>{media || 'Pilih folder media…'}</span>
            </button>
            <div className="setup__actions setup__actions--row">
              <button type="button" className="setup__secondary" onClick={() => setStep('pick')}>
                Kembali
              </button>
              <button type="button" className="setup__primary" disabled={busy} onClick={start}>
                {media ? 'Impor chat' : 'Lewati, tanpa media'}
              </button>
            </div>
          </>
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

        {error && step !== 'import' && <p className="setup__error">{error}</p>}
        {mode === 'setup' && step === 'pick' && <p className="setup__foot">Data disimpan di {dataDir}</p>}
      </div>
    </div>
  )
}
