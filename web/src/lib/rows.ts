import { minutesBetween } from './format'
import type { Message } from './types'

/** What the chat list renders per item: one message, or an album of several. */
export type Row = { m: Message; album?: Message[] }

/** WhatsApp folds runs of at least this many photos/videos into one album. */
const ALBUM_MIN = 4
/** Consecutive album items are at most this far apart (export has no seconds). */
const ALBUM_GAP_MIN = 2

/** Photos and videos without caption that can actually be shown. */
export const isVisual = (m: Message) =>
  (m.type === 'image' || m.type === 'video') && !!m.attachment?.available && !m.isViewOnce

const albumable = (m: Message) => isVisual(m) && !m.body

export const rowFirst = (r: Row) => r.m
export const rowLast = (r: Row) => r.album?.at(-1) ?? r.m
export const rowHas = (r: Row, seq: number) => (r.album ? r.album.some((m) => m.seq === seq) : r.m.seq === seq)

/** Groups messages (ascending seq) into rows; dayKey keeps albums within one day. */
export function groupRows(messages: Message[], dayKey: (sentAt: string) => string): Row[] {
  const rows: Row[] = []
  let run: Message[] = []

  const flush = () => {
    if (run.length >= ALBUM_MIN) rows.push({ m: run[0], album: run })
    else for (const m of run) rows.push({ m })
    run = []
  }

  for (const m of messages) {
    const prev = run.at(-1)
    const continues =
      prev &&
      albumable(m) &&
      m.sender === prev.sender &&
      dayKey(m.sentAt) === dayKey(prev.sentAt) &&
      minutesBetween(prev.sentAt, m.sentAt) <= ALBUM_GAP_MIN
    if (!continues) flush()
    if (albumable(m)) run.push(m)
    else rows.push({ m })
  }
  flush()
  return rows
}
