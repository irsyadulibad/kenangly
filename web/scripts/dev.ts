// Runs the Go API and the Vite dev server together; stopping one stops both.
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..')

const procs = [
  Bun.spawn(['go', 'run', './api/cmd/chat-api', '--addr', '127.0.0.1:8080'], {
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
  }),
  Bun.spawn(['bunx', '--bun', 'vite', ...process.argv.slice(2)], {
    cwd: join(root, 'web'),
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
