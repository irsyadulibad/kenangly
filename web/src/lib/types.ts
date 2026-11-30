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
  /** From link-media's probe; null when unknown. */
  width: number | null
  height: number | null
  /** Seconds, for video and audio. */
  duration: number | null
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
  /** The archive owner set on the server (kenangly setup), if any. */
  me?: string
}

export interface SeekResult {
  seq: number
  sentAt: string
}

// Mirrors api/internal/server/stats.go. Days are "YYYY-MM-DD" in the requested offset.

export interface DayRange {
  days: number
  from: string
  to: string
}

export interface PersonStats {
  name: string
  messages: number
  words: number
  stickers: number
  voice: number
  /** Photos, videos and video notes. */
  media: number
  deleted: number
  /** First messages after 6+ hours of quiet. */
  starts: number
  replyMedianSec: number | null
  /** Replies sent within 5 minutes, 0–100. */
  replyFastPct: number | null
}

export interface MonthStats {
  month: string
  counts: Record<string, number>
  total: number
}

export interface CountStat {
  key: string
  count: number
}

export interface Stats {
  offsetMinutes: number
  total: number
  firstDay: string
  lastDay: string
  days: number
  activeDays: number
  longestStreak: DayRange
  longestGap: DayRange
  busiestDay: { day: string; count: number }
  people: PersonStats[]
  months: MonthStats[]
  /** [weekday, Monday = 0][hour] */
  heatmap: number[][]
  types: CountStat[]
  topEmoji: CountStat[]
  /** "YYYY-MM-DD" → messages that day (active days only). */
  daily: Record<string, number>
}

export type GalleryKind = 'visual' | 'voice' | 'document'

export interface GalleryPage {
  messages: Message[]
  total: number
  nextBefore: number | null
}

export interface StickerUse {
  attachment: Attachment
  count: number
  lastSeq: number
  sender: string | null
}

/** One calendar day of the chat; mirrors api/internal/server/memories.go. */
/** Background music from Openverse (Creative Commons). */
export interface Track {
  id: string
  title: string
  creator: string
  /** Seconds; 0 when unknown. */
  duration: number
  /** e.g. "CC BY-NC 3.0" */
  license: string
  licenseUrl: string
  /** The track's page at its provider, for credit. */
  sourceUrl: string
}

export interface Memory {
  day: string
  yearsAgo?: number
  count: number
  counts: Record<string, number>
  firstSeq: number
  highlights: Message[]
  media: Message[]
}

// Mirrors api/internal/server/words.go.

export interface WordCount {
  /** Canonical key: spelling variants folded together. */
  key: string
  /** Most common spelling. */
  word: string
  count: number
  bySender?: Record<string, number>
}

export interface PersonWords {
  name: string
  /** Words written, filler included. */
  total: number
  /** Different words. */
  distinct: number
  top: WordCount[]
  /** Used far more by this person than by the others. */
  signature: WordCount[]
}

export interface WordsResult {
  top: WordCount[]
  people: PersonWords[]
}

export interface TrendSeries {
  key: string
  word: string
  total: number
  /** Per month, aligned with TrendResult.months. */
  counts: number[]
  perSender: Record<string, number[]>
}

export interface TrendResult {
  months: string[]
  series: TrendSeries[]
}

// Mirrors api/internal/server/milestones.go.

export type MilestoneKind =
  | 'first_message'
  | 'first_reply'
  | 'first_photo'
  | 'first_voice'
  | 'first_video'
  | 'first_sticker'
  | 'first_sayang'
  | 'first_kangen'
  | 'first_love'
  | 'count'
  | 'longest_message'
  | 'busiest_day'
  | 'longest_streak'
  | 'comeback'
  | 'anniversary'

export interface Milestone {
  kind: MilestoneKind
  /** Message number, messages that day, days, years or characters, by kind. */
  value?: number
  message: Message
}

export interface MilestonesResult {
  offsetMinutes: number
  firstDay: string
  lastDay: string
  total: number
  /** A message every day from the first to the last. */
  neverMissed: boolean
  milestones: Milestone[]
}
