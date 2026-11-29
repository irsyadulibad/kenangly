// Mirrors api/internal/server/messages.go.

export type MessageType =
  | 'text'
  | 'image'
  | 'sticker'
  | 'voice'
  | 'video'
  | 'video_note'
  | 'audio'
  | 'document'
  | 'contact'
  | 'location'
  | 'deleted'
  | 'media_omitted'
  | 'system'
  | 'unknown'

export interface Attachment {
  id: number
  filename: string
  kind: string
  mimeType: string | null
  size: number | null
  available: boolean
}

export interface Message {
  seq: number
  sentAt: string
  sender: string | null
  type: MessageType
  body: string | null
  attachment: Attachment | null
  isEdited: boolean
  isOmitted: boolean
  isViewOnce: boolean
  latitude: number | null
  longitude: number | null
  event: string | null
  actor: string | null
}

export interface MessagePage {
  messages: Message[]
  hasOlder: boolean
  hasNewer: boolean
}

export interface SearchHit {
  seq: number
  sentAt: string
  sender: string | null
  type: MessageType
  /** Matches are wrapped in \u0002 … \u0003. */
  snippet: string
}

export interface SearchPage {
  hits: SearchHit[]
  total: number
  /** Pass as `before` to get older hits; null when there are none. */
  nextBefore: number | null
}

export interface Health {
  ok: boolean
  messages: number
  media: boolean
  /** Senders, most active first. */
  participants: string[]
  /** sentAt of the first and last message; null when the chat is empty. */
  firstAt: string | null
  lastAt: string | null
}

export interface SeekResult {
  seq: number
  sentAt: string
}
