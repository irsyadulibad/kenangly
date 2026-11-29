import { useCallback, useEffect, useState } from 'react'
import { ChatView } from './components/ChatView'
import { GalleryPage } from './components/gallery/GalleryPage'
import { MemoriesPage } from './components/memories/MemoriesPage'
import { WrappedPage } from './components/wrapped/WrappedPage'
import { MemoryVideoPage } from './components/memvideo/MemoryVideoPage'
import { StatsPage } from './components/stats/StatsPage'
import { StarredPage } from './components/starred/StarredPage'
import { WordsPage } from './components/words/WordsPage'
import { TimeZoneProvider } from './components/TimeZoneProvider'
import { api } from './lib/api'
import type { Health } from './lib/types'

const POV_KEY = 'personal-chat:pov'
const NAMES_KEY = 'personal-chat:names'

/** Display-name aliases keyed by the sender name in the export. */
function loadNames(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

// Overlays above the chat, each with its own URL so the phone's back button works.
type Route = 'chat' | 'stats' | 'media' | 'memories' | 'wrapped' | 'video' | 'starred' | 'words'
const paths: Record<string, Route> = { '/stats': 'stats', '/gallery': 'media', '/memories': 'memories', '/wrapped': 'wrapped', '/memory-video': 'video', '/starred': 'starred', '/words': 'words' }
const routeOf = (): Route => paths[location.pathname] ?? 'chat'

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
  const [names, setNames] = useState(loadNames)
  const [route, setRoute] = useState(routeOf)
  // Bumped to make the chat jump to a message picked elsewhere (gallery).
  const [jump, setJump] = useState<{ seq: number } | null>(null)

  useEffect(() => {
    const onPop = () => setRoute(routeOf())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigate = useCallback((path: string) => {
    history.pushState({ inApp: true }, '', path)
    setRoute(routeOf())
  }, [])

  /** Back to the page we came from, or to parent when opened directly. */
  const goBack = useCallback((parent: string) => {
    if (history.state?.inApp) history.back()
    else {
      history.replaceState(null, '', parent)
      setRoute(routeOf())
    }
  }, [])

  const openStats = useCallback(() => navigate('/stats'), [navigate])
  const closeStats = useCallback(() => goBack('/'), [goBack])
  const openGallery = useCallback(() => navigate('/gallery'), [navigate])
  const closeGallery = useCallback(() => goBack('/stats'), [goBack])
  const openMemories = useCallback(() => navigate('/memories'), [navigate])
  const closeMemories = useCallback(() => goBack('/'), [goBack])
  const openWrapped = useCallback(() => navigate('/wrapped'), [navigate])
  const closeWrapped = useCallback(() => goBack('/stats'), [goBack])
  const openVideo = useCallback((day: string) => navigate(`/memory-video?day=${day}`), [navigate])
  const closeVideo = useCallback(() => goBack('/memories'), [goBack])
  const openWords = useCallback((word?: string) => navigate(word ? `/words?w=${encodeURIComponent(word)}` : '/words'), [navigate])
  const closeWords = useCallback(() => goBack('/stats'), [goBack])
  const openStarred = useCallback(() => navigate('/starred'), [navigate])
  const closeStarred = useCallback(() => goBack('/'), [goBack])

  // A new history entry, so back returns to the gallery the item came from.
  // replace: take over the current entry (the photo viewer's) instead.
  const showInChat = useCallback(
    (seq: number, replace = false) => {
      if (replace) {
        history.replaceState({ inApp: true }, '', `/?seq=${seq}`)
        setRoute(routeOf())
      } else navigate(`/?seq=${seq}`)
      setJump({ seq })
    },
    [navigate],
  )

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

  const changeName = (original: string, display: string) => {
    setNames((prev) => {
      const next = { ...prev, [original]: display }
      if (!display.trim()) delete next[original]
      localStorage.setItem(NAMES_KEY, JSON.stringify(next))
      return next
    })
  }

  const nameOf = useCallback((original: string) => names[original]?.trim() || original, [names])

  if (error) return <div className="chat-status">API tidak bisa dihubungi: {error}</div>
  if (!health || !me) return <div className="chat-status">Memuat…</div>

  return (
    <TimeZoneProvider>
      <ChatView
        me={me}
        participants={health.participants}
        onChangeMe={changeMe}
        names={names}
        nameOf={nameOf}
        onChangeName={changeName}
        total={health.messages}
        firstAt={health.firstAt}
        lastAt={health.lastAt}
        onOpenStats={openStats}
        onOpenMemories={openMemories}
        onOpenStarred={openStarred}
        jump={jump}
        covered={route !== 'chat'}
      />
      {/* Overlays stay stacked so each keeps its scroll position on the way back. */}
      {(route === 'stats' || route === 'media' || route === 'words') && (
        <StatsPage
          participants={health.participants}
          me={me}
          nameOf={nameOf}
          onClose={closeStats}
          onOpenGallery={openGallery}
          onOpenMemories={openMemories}
          onOpenWrapped={openWrapped}
          onOpenWords={openWords}
          covered={route !== 'stats'}
        />
      )}
      {route === 'media' && <GalleryPage me={me} nameOf={nameOf} onClose={closeGallery} onShowInChat={showInChat} />}
      {route === 'wrapped' && (
        <WrappedPage participants={health.participants} me={me} nameOf={nameOf} onClose={closeWrapped} />
      )}
      {route === 'words' && <WordsPage participants={health.participants} nameOf={nameOf} onClose={closeWords} />}
      {route === 'starred' && (
        <StarredPage me={me} participants={health.participants} nameOf={nameOf} onClose={closeStarred} onShowInChat={showInChat} />
      )}
      {route === 'video' && <MemoryVideoPage participants={health.participants} me={me} nameOf={nameOf} onClose={closeVideo} />}
      {route === 'memories' && (
        <MemoriesPage
          participants={health.participants}
          me={me}
          nameOf={nameOf}
          firstAt={health.firstAt}
          onClose={closeMemories}
          onShowInChat={showInChat}
          onMakeVideo={openVideo}
        />
      )}
    </TimeZoneProvider>
  )
}

export default App
