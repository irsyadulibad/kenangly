import { useEffect, useState } from 'react'
import { ChatView } from './components/ChatView'
import { TimeZoneProvider } from './components/TimeZoneProvider'
import { api } from './lib/api'
import type { Health } from './lib/types'

const POV_KEY = 'personal-chat:pov'

/** Default POV (right-hand bubbles). Override with VITE_ME in web/.env.local. */
const DEFAULT_ME = import.meta.env.VITE_ME ?? 'Irsyad'

function initialPov(participants: string[]): string {
  for (const name of [localStorage.getItem(POV_KEY), DEFAULT_ME]) {
    if (name && participants.includes(name)) return name
  }
  return participants[0] ?? DEFAULT_ME
}

function App() {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [me, setMe] = useState<string | null>(null)

  useEffect(() => {
    api
      .health()
      .then((h) => {
        setHealth(h)
        setMe(initialPov(h.participants))
      })
      .catch((e: Error) => setError(e.message))
  }, [])

  const changeMe = (name: string) => {
    localStorage.setItem(POV_KEY, name)
    setMe(name)
  }

  if (error) return <div className="chat-status">API tidak bisa dihubungi: {error}</div>
  if (!health || !me) return <div className="chat-status">Memuat…</div>

  return (
    <TimeZoneProvider>
      <ChatView me={me} participants={health.participants} onChangeMe={changeMe} total={health.messages} />
    </TimeZoneProvider>
  )
}

export default App
