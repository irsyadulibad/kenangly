import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChatView } from './components/ChatView'
import { GalleryPage } from './components/gallery/GalleryPage'
import { MemoriesPage } from './components/memories/MemoriesPage'
import { WrappedPage } from './components/wrapped/WrappedPage'
import { MemoryVideoPage } from './components/memvideo/MemoryVideoPage'
import { StatsPage } from './components/stats/StatsPage'
import { StarredPage } from './components/starred/StarredPage'
import { WordsPage } from './components/words/WordsPage'
import { MomentsPage } from './components/moments/MomentsPage'
import { LockScreen } from './components/LockScreen'
import { DesktopSetup } from './components/desktop/DesktopSetup'
import { SharePanel } from './components/desktop/SharePanel'
import { TimeZoneProvider } from './components/TimeZoneProvider'
import { api, LOCKED_EVENT, type AuthStatus } from './lib/api'
import { DesktopContext, desktopState, type DesktopState } from './lib/desktop'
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
type Route = 'chat' | 'stats' | 'media' | 'memories' | 'wrapped' | 'video' | 'starred' | 'words' | 'moments'
const paths: Record<string, Route> = {
  '/stats': 'stats',
  '/gallery': 'media',
  '/memories': 'memories',
  '/wrapped': 'wrapped',
  '/memory-video': 'video',
  '/starred': 'starred',
  '/words': 'words',
  '/moments': 'moments',
}
const routeOf = (): Route => paths[location.pathname] ?? 'chat'

/** Default POV (right-hand bubbles): the one picked in settings, VITE_ME in
 *  web/.env.local, the owner set on the server, else the most active sender. */
function initialPov(participants: string[], serverMe?: string): string {
  for (const name of [localStorage.getItem(POV_KEY), import.meta.env.VITE_ME, serverMe]) {
    if (name && participants.includes(name)) return name
  }
  return participants[0] ?? ''
}

function App() {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [me, setMe] = useState<string | null>(null)
  const [names, setNames] = useState(loadNames)
  const [route, setRoute] = useState(routeOf)
  // Bumped to make the chat jump to a message picked elsewhere (gallery).
  const [jump, setJump] = useState<{ seq: number } | null>(null)
  // PIN lock: the app stays mounted under the lock screen, so unlocking
  // returns to the same place.
  const [auth, setAuth] = useState<AuthStatus | null>(null)
  const [locked, setLocked] = useState(false)
  // A request was refused mid-use; its view may show an error, so it remounts on unlock.
  const refused = useRef(false)
  const [generation, setGeneration] = useState(0)
  // The desktop app: undefined while asking, null in a browser.
  const [desk, setDesk] = useState<DesktopState | null | undefined>(undefined)
  const [deskView, setDeskView] = useState<'update' | 'share' | null>(null)
  // The archive exists (always, outside the desktop app before setup).
  const archiveReady = desk !== undefined && (desk === null || desk.configured)

  useEffect(() => {
    void desktopState().then(setDesk)
  }, [])

  const deskContext = useMemo(
    () =>
      desk
        ? { state: desk, setState: setDesk, openUpdate: () => setDeskView('update'), openShare: () => setDeskView('share') }
        : null,
    [desk],
  )

  useEffect(() => {
    if (!archiveReady) return
    api
      .authStatus()
      .then((st) => {
        setAuth(st)
        setLocked(st.enabled && !st.authenticated)
      })
      .catch((e: Error) => setError(e.message))
  }, [archiveReady])

  useEffect(() => {
    const onLocked = () => {
      refused.current = true
      setLocked(true)
      api
        .authStatus()
        .then(setAuth)
        .catch(() => {})
    }
    window.addEventListener(LOCKED_EVENT, onLocked)
    return () => window.removeEventListener(LOCKED_EVENT, onLocked)
  }, [])

  // Back after longer than the lock timeout: ask the server before showing anything.
  useEffect(() => {
    if (!auth?.enabled) return
    const lockAfterMs = (auth.lockAfterSec ?? 1800) * 1000
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now()
        return
      }
      if (!hiddenAt || Date.now() - hiddenAt < lockAfterMs - 5000) return
      api
        .authStatus()
        .then((st) => {
          if (st.authenticated) return
          setAuth(st)
          setLocked(true)
        })
        .catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [auth?.enabled, auth?.lockAfterSec])

  const unlock = useCallback(() => {
    setLocked(false)
    if (refused.current) {
      refused.current = false
      setGeneration((g) => g + 1)
    }
  }, [])

  const lockNow = useCallback(() => {
    void api.logout().finally(() => {
      setLocked(true)
      api
        .authStatus()
        .then(setAuth)
        .catch(() => {})
    })
  }, [])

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
  const openMoments = useCallback(() => navigate('/moments'), [navigate])
  const closeMoments = useCallback(() => goBack('/stats'), [goBack])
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

  // The chat itself loads once unlocked.
  const ready = auth != null && !locked
  useEffect(() => {
    if (!ready || health) return
    api
      .health()
      .then((h) => {
        setHealth(h)
        setMe(initialPov(h.participants, h.me))
      })
      .catch((e: Error) => e.message !== 'locked' && setError(e.message))
  }, [ready, health])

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

  if (desk === undefined) return <div className="chat-status">Memuat…</div>
  if (desk && !desk.configured) return <DesktopSetup mode="setup" dataDir={desk.dataDir} onDone={() => location.reload()} />
  if (error) return <div className="chat-status">API tidak bisa dihubungi: {error}</div>
  const lockScreen = auth && locked && <LockScreen digits={auth.digits ?? 0} retryAfter={auth.retryAfter} onUnlocked={unlock} />
  if (!health || !me) return lockScreen || <div className="chat-status">Memuat…</div>

  return (
    <DesktopContext.Provider value={deskContext}>
      <div key={generation} className="app" inert={locked || deskView != null} aria-hidden={locked || undefined}>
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
            onLock={auth?.enabled ? lockNow : undefined}
            jump={jump}
            covered={route !== 'chat'}
          />
          {/* Overlays stay stacked so each keeps its scroll position on the way back. */}
          {(route === 'stats' || route === 'media' || route === 'words' || route === 'moments') && (
            <StatsPage
              participants={health.participants}
              me={me}
              nameOf={nameOf}
              onClose={closeStats}
              onOpenGallery={openGallery}
              onOpenMemories={openMemories}
              onOpenWrapped={openWrapped}
              onOpenWords={openWords}
          onOpenMoments={openMoments}
              covered={route !== 'stats'}
            />
          )}
          {route === 'media' && <GalleryPage me={me} nameOf={nameOf} onClose={closeGallery} onShowInChat={showInChat} />}
          {route === 'wrapped' && <WrappedPage participants={health.participants} me={me} nameOf={nameOf} onClose={closeWrapped} />}
          {route === 'words' && <WordsPage participants={health.participants} nameOf={nameOf} onClose={closeWords} />}
          {route === 'moments' && <MomentsPage me={me} nameOf={nameOf} onClose={closeMoments} onShowInChat={showInChat} />}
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
      </div>
      {desk && !locked && deskView === 'update' && (
        <DesktopSetup mode="update" dataDir={desk.dataDir} onDone={() => location.reload()} onCancel={() => setDeskView(null)} />
      )}
      {desk && !locked && deskView === 'share' && <SharePanel state={desk} onState={setDesk} onClose={() => setDeskView(null)} />}
      {lockScreen}
    </DesktopContext.Provider>
  )
}

export default App
