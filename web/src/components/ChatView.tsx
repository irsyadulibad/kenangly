import { useCallback, useEffect, useRef, useState } from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { api } from '../lib/api'
import { useTimeZone } from '../lib/timezone'
import type { Message } from '../lib/types'
import { Icon } from './Icon'
import { MessageItem } from './MessageItem'
import { SettingsMenu } from './SettingsMenu'

const PAGE = 150

interface Props {
  me: string
  participants: string[]
  onChangeMe: (name: string) => void
  names: Record<string, string>
  nameOf: (original: string) => string
  onChangeName: (original: string, display: string) => void
  total: number
}

export function ChatView({ me, participants, onChangeMe, names, nameOf, onChangeName, total }: Props) {
  const [messages, setMessages] = useState<Message[]>([])
  const [hasOlder, setHasOlder] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [atBottom, setAtBottom] = useState(true)
  // sentAt of the top visible message; its label follows the selected timezone.
  const [floatingAt, setFloatingAt] = useState<string | null>(null)
  const [scrolling, setScrolling] = useState(false)
  const virtuoso = useRef<VirtuosoHandle>(null)
  const { fmt } = useTimeZone()

  useEffect(() => {
    api
      .messages(undefined, PAGE)
      .then((page) => {
        setMessages(page.messages)
        setHasOlder(page.hasOlder)
      })
      .catch((e: Error) => setError(e.message))
  }, [])

  const loadOlder = useCallback(() => {
    if (loading || !hasOlder || messages.length === 0) return
    setLoading(true)
    api
      .messages({ before: messages[0].seq }, PAGE)
      .then((page) => {
        setMessages((prev) => [...page.messages, ...prev])
        setHasOlder(page.hasOlder)
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [loading, hasOlder, messages])

  if (error) return <div className="chat-status">Gagal memuat: {error}</div>
  if (messages.length === 0) return <div className="chat-status">Memuat percakapan…</div>

  // seq is contiguous, so it doubles as Virtuoso's absolute index and keeps
  // the scroll position stable when older pages are prepended.
  const firstItemIndex = messages[0].seq
  const other = participants.find((p) => p !== me)
  const otherName = other ? nameOf(other) : undefined

  return (
    <div className="chat">
      <header className="chat-header">
        <div className="avatar">{otherName ? [...otherName][0].toUpperCase() : '?'}</div>
        <div className="chat-header__text">
          <strong>{otherName ?? 'Chat'}</strong>
          <small>{total.toLocaleString('id-ID')} pesan</small>
        </div>
        <SettingsMenu
          me={me}
          participants={participants}
          onChangeMe={onChangeMe}
          names={names}
          nameOf={nameOf}
          onChangeName={onChangeName}
        />
      </header>

      <div className="chat-body">
        {floatingAt && (
          <div className={`floating-day${scrolling ? ' is-visible' : ''}`}>
            <span>{fmt.dayLabel(floatingAt)}</span>
          </div>
        )}

        <Virtuoso
          ref={virtuoso}
          className="chat-scroller"
          data={messages}
          firstItemIndex={firstItemIndex}
          initialTopMostItemIndex={messages.length - 1}
          computeItemKey={(_, m) => m.seq}
          startReached={loadOlder}
          increaseViewportBy={{ top: 1200, bottom: 600 }}
          atBottomStateChange={setAtBottom}
          isScrolling={setScrolling}
          rangeChanged={({ startIndex }) => {
            const m = messages[startIndex - firstItemIndex]
            if (m) setFloatingAt(m.sentAt)
          }}
          itemContent={(index, m) => {
            const i = index - firstItemIndex
            return <MessageItem m={m} prev={messages[i - 1]} next={messages[i + 1]} me={me} nameOf={nameOf} />
          }}
          components={{
            Header: () => (
              <div className="chat-loader">{hasOlder ? (loading ? 'Memuat pesan lama…' : '') : 'Awal percakapan'}</div>
            ),
            Footer: () => <div className="chat-footer-space" />,
          }}
        />

        <button
          type="button"
          className={`scroll-bottom${atBottom ? '' : ' is-visible'}`}
          aria-label="Ke pesan terbaru"
          onClick={() => virtuoso.current?.scrollToIndex({ index: 'LAST', behavior: 'smooth' })}
        >
          <Icon name="arrowDown" size={20} />
        </button>
      </div>
    </div>
  )
}
