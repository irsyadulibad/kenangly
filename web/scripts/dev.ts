// Runs the Go API and the Vite dev server together; stopping one stops both.
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..')

// Repo-root .env.local (git-ignored) configures the API, e.g. CHAT_MEDIA_ROOT.
const envFile = Bun.file(join(root, '.env.local'))
const env: Record<string, string | undefined> = { ...process.env }
if (await envFile.exists()) {
  for (const line of (await envFile.text()).split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}

// CHAT_ADDR moves the API off 8080 when another app holds it (on Windows,
// Steam does); Vite's proxy follows it through CHAT_API_URL.
const addr = env.CHAT_ADDR || '127.0.0.1:8080'
env.CHAT_API_URL ||= `http://${addr.startsWith(':') ? `127.0.0.1${addr}` : addr}`

const procs = [
  Bun.spawn(['go', 'run', './api/cmd/chat-api', '--addr', addr], {
    cwd: root,
    env,
    stdout: 'inherit',
    stderr: 'inherit',
  }),
  Bun.spawn(['bunx', '--bun', 'vite', ...process.argv.slice(2)], {
    cwd: join(root, 'web'),
    env,
    stdout: 'inherit',
    stderr: 'inherit',
  }),
]

const stop = () => procs.forEach((p) => p.kill())
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

const code = await Promise.race(procs.map((p) => p.exited))
stop()
process.exit(code)
