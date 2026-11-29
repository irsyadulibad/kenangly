// The animated memory video: a title card, a chat excerpt that types itself
// out bubble by bubble, and a closing card. draw(t) renders the frame at t
// seconds, so the preview and the recording are the same pictures.

import type { Message } from '../../lib/types'
import { background, roundRect, setFont, stars, text, wrapLines, type Ctx } from '../wrapped/draw'

export const W = 1080
export const H = 1920

export type ThemeKey = 'senja' | 'malam' | 'pastel'

interface Theme {
  label: string
  bg: string[]
  blobs: [number, number, number, string][]
  stars?: boolean
  ink: string // text on the background
  inBg: string
  inInk: string
  outBg: string
  outInk: string
  meta: string // timestamps inside incoming bubbles
  outMeta: string
}

export const THEMES: Record<ThemeKey, Theme> = {
  senja: {
    label: 'Senja',
    bg: ['#ff9a8b', '#ff6a88', '#b8338a'],
    blobs: [
      [0.9, 0.1, 0.7, 'rgba(255,214,165,0.6)'],
      [0.1, 0.9, 0.8, 'rgba(110,40,160,0.45)'],
    ],
    ink: '#fff',
    inBg: 'rgba(255,255,255,0.94)',
    inInk: '#2b1630',
    outBg: '#3b1d4a',
    outInk: '#fff',
    meta: 'rgba(43,22,48,0.5)',
    outMeta: 'rgba(255,255,255,0.6)',
  },
  malam: {
    label: 'Malam',
    bg: ['#020617', '#0b1d3a', '#1e3a8a'],
    blobs: [
      [0.85, 0.12, 0.45, 'rgba(253,230,138,0.25)'],
      [0.15, 1, 0.8, 'rgba(59,130,246,0.35)'],
    ],
    stars: true,
    ink: '#fff',
    inBg: 'rgba(30,41,59,0.92)',
    inInk: '#f1f5f9',
    outBg: '#2563eb',
    outInk: '#fff',
    meta: 'rgba(241,245,249,0.5)',
    outMeta: 'rgba(255,255,255,0.65)',
  },
  pastel: {
    label: 'Pastel',
    bg: ['#fde68a', '#fbcfe8', '#c4b5fd'],
    blobs: [
      [0.85, 0.15, 0.6, 'rgba(255,255,255,0.55)'],
      [0.1, 0.9, 0.6, 'rgba(244,114,182,0.35)'],
    ],
    ink: '#1d1033',
    inBg: 'rgba(255,255,255,0.95)',
    inInk: '#1d1033',
    outBg: '#7c3aed',
    outInk: '#fff',
    meta: 'rgba(29,16,51,0.45)',
    outMeta: 'rgba(255,255,255,0.65)',
  },
}

export interface VideoInput {
  messages: Message[]
  images: Map<number, HTMLImageElement> // attachment id → loaded image
  me: string
  /** Shown in the chat header; null hides it. */
  otherName: string | null
  kicker: string // "1 tahun lalu"
  dateLabel: string // "Sabtu, 29 November 2025"
  dayCount: number // messages that day
  pairLabel: string // "Irsyad & Caca" or "Aku & Kamu"
  time: (sentAt: string) => string
  theme: ThemeKey
}

interface Item {
  m: Message
  out: boolean
  kind: 'text' | 'image' | 'sticker'
  lines: string[]
  inlineTime: boolean
  w: number
  h: number
  img?: HTMLImageElement
  time: string
  at: number // seconds when it pops in
  typingFrom: number | null // typing indicator shown from here until `at`
}

export interface Timeline {
  duration: number
  /** Renders the frame at t seconds onto the context the timeline was built with. */
  draw: (t: number) => void
}

// Layout constants, in px at 1080 wide.
const FONT = 48
const LINE = 64
const PAD_X = 34
const PAD_Y = 24
const META = 26
const MAX_W = 760
const AREA_TOP = 360
const AREA_BOTTOM = 1640
const SIDE = 70
const GAP_SAME = 14
const GAP_SWITCH = 32
const TYPING_H = 96

const TITLE = 2.8 // seconds the title card holds
const POP = 0.38 // bubble entrance
const TYPING = 0.95
const END = 3.8
const CHAT_FADE = 0.5 // chat fades out before the closing card comes in

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3
const easeOutBack = (x: number) => {
  const c = 1.5
  const p = clamp01(x) - 1
  return 1 + (c + 1) * p ** 3 + c * p ** 2
}

/** What can be shown as a bubble; everything else is skipped. */
export function usable(m: Message): boolean {
  if (m.type === 'text') return !!m.body?.trim()
  if (m.type === 'image') return !!m.attachment?.available && !m.isViewOnce
  if (m.type === 'sticker') return !!m.attachment?.available && !!m.attachment.mimeType?.startsWith('image/')
  return false
}

export function buildTimeline(ctx: Ctx, input: VideoInput): Timeline {
  const theme = THEMES[input.theme]

  // 1. Measure every bubble.
  setFont(ctx, FONT, 500)
  const items: Item[] = []
  for (const m of input.messages) {
    const out = m.sender === input.me
    const time = input.time(m.sentAt)
    if (m.type === 'text') {
      let body = m.body!.trim()
      if (body.length > 220) body = `${body.slice(0, 217).trimEnd()}…`
      setFont(ctx, FONT, 500)
      const lines = wrapLines(ctx, body, MAX_W - PAD_X * 2)
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width))
      const last = ctx.measureText(lines.at(-1)!).width
      setFont(ctx, META, 500)
      const tw = ctx.measureText(time).width
      // Time sits on the last line when there is room, like WhatsApp.
      const inlineTime = last + 24 + tw <= MAX_W - PAD_X * 2
      const contentW = Math.max(widest, inlineTime ? last + 24 + tw : tw)
      const h = PAD_Y * 2 + lines.length * LINE + (inlineTime ? 0 : META + 10)
      items.push({ m, out, kind: 'text', lines, inlineTime, w: Math.min(MAX_W, contentW + PAD_X * 2), h, time, at: 0, typingFrom: null })
    } else {
      const img = input.images.get(m.attachment!.id)
      if (!img) continue
      if (m.type === 'sticker') {
        items.push({ m, out, kind: 'sticker', lines: [], inlineTime: false, w: 320, h: 320, img, time, at: 0, typingFrom: null })
      } else {
        const ratio = Math.min(1.5, Math.max(0.7, img.naturalWidth / img.naturalHeight || 1))
        const w = 600
        items.push({ m, out, kind: 'image', lines: [], inlineTime: false, w, h: w / ratio + 16, img, time, at: 0, typingFrom: null })
      }
    }
  }

  // 2. Schedule: a typing pause before each new speaker, a beat between
  //    messages from the same person, and reading time per bubble.
  let cursor = TITLE + 0.3
  items.forEach((it, i) => {
    const prev = items[i - 1]
    if (!prev || prev.out !== it.out) {
      it.typingFrom = cursor
      it.at = cursor + TYPING
    } else it.at = cursor + 0.35
    const read =
      it.kind === 'text' ? 0.55 + Math.min(it.lines.join(' ').length, 150) * 0.017 : it.kind === 'image' ? 1.7 : 1.1
    cursor = it.at + read
  })
  const chatEnd = cursor + 0.5
  const duration = chatEnd + END

  const gapBefore = (i: number) => (i === 0 ? 0 : items[i - 1].out === items[i].out ? GAP_SAME : GAP_SWITCH)
  const areaH = AREA_BOTTOM - TYPING_H - AREA_TOP

  function drawBubble(it: Item, y: number, alpha: number, p: number) {
    const x = it.out ? W - SIDE - it.w : SIDE
    const scale = 0.88 + 0.12 * easeOutBack(p)
    ctx.save()
    ctx.globalAlpha = alpha
    // Grow from the corner nearest its speaker.
    const ox = it.out ? x + it.w : x
    ctx.translate(ox, y + it.h)
    ctx.scale(scale, scale)
    ctx.translate(-ox, -(y + it.h))
    ctx.translate(0, (1 - easeOut(p)) * 26)

    if (it.kind === 'sticker') {
      ctx.drawImage(it.img!, x, y, it.w, it.h)
      ctx.restore()
      return
    }

    ctx.shadowColor = 'rgba(0,0,0,0.12)'
    ctx.shadowBlur = 18
    ctx.shadowOffsetY = 4
    roundRect(ctx, x, y, it.w, it.h, 34, it.out ? theme.outBg : theme.inBg)
    ctx.shadowColor = 'transparent'

    const ink = it.out ? theme.outInk : theme.inInk
    const meta = it.out ? theme.outMeta : theme.meta
    if (it.kind === 'image') {
      const pad = 8
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x + pad, y + pad, it.w - pad * 2, it.h - pad * 2, 28)
      ctx.clip()
      // cover-fit
      const iw = it.img!.naturalWidth
      const ih = it.img!.naturalHeight
      const bw = it.w - pad * 2
      const bh = it.h - pad * 2
      const s = Math.max(bw / iw, bh / ih)
      ctx.drawImage(it.img!, x + pad + (bw - iw * s) / 2, y + pad + (bh - ih * s) / 2, iw * s, ih * s)
      ctx.restore()
      roundRect(ctx, x + it.w - 130, y + it.h - 62, 108, 42, 21, 'rgba(0,0,0,0.38)')
      text(ctx, it.time, x + it.w - 76, y + it.h - 32, { size: META, weight: 600, align: 'center', color: '#fff' })
    } else {
      it.lines.forEach((l, li) =>
        text(ctx, l, x + PAD_X, y + PAD_Y + LINE * (li + 1) - 16, { size: FONT, weight: 500, color: ink }),
      )
      text(ctx, it.time, x + it.w - PAD_X, y + it.h - PAD_Y + (it.inlineTime ? -14 : -4), {
        size: META,
        weight: 500,
        align: 'right',
        color: meta,
      })
    }
    ctx.restore()
  }

  function drawTyping(out: boolean, t: number, alpha: number) {
    const w = 150
    const h = 84
    const x = out ? W - SIDE - w : SIDE
    const y = AREA_BOTTOM - h
    ctx.save()
    ctx.globalAlpha = alpha
    roundRect(ctx, x, y, w, h, 34, out ? theme.outBg : theme.inBg)
    for (let i = 0; i < 3; i++) {
      const bounce = Math.sin((t * 7 - i * 0.7) % (Math.PI * 2))
      ctx.globalAlpha = alpha * (0.45 + 0.4 * Math.max(0, bounce))
      ctx.fillStyle = out ? theme.outInk : theme.inInk
      ctx.beginPath()
      ctx.arc(x + 45 + i * 30, y + h / 2 - Math.max(0, bounce) * 8, 9, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  // Painted once; each frame only moves it a little (cheap enough for phones).
  const bg = document.createElement('canvas')
  bg.width = W
  bg.height = H
  const bgCtx = bg.getContext('2d')!
  background(bgCtx, W, H, theme.bg, theme.blobs)
  if (theme.stars) stars(bgCtx, W, H, 80)

  function drawBackground(t: number) {
    const zoom = 1.08
    const dx = (W * (zoom - 1)) / 2 + Math.sin(t * 0.25) * W * 0.03
    const dy = (H * (zoom - 1)) / 2 + Math.cos(t * 0.2) * H * 0.02
    ctx.drawImage(bg, -dx, -dy, W * zoom, H * zoom)
  }

  function drawTitle(t: number) {
    const appear = easeOut(t / 0.8)
    const leave = easeOut((t - (TITLE - 0.3)) / 0.6)
    const alpha = appear * (1 - leave)
    if (alpha <= 0) return
    const dy = (1 - appear) * 40 - leave * 80
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(0, dy)
    const [weekday, ...rest] = input.dateLabel.split(', ')
    text(ctx, input.kicker.toUpperCase(), 90, 700, { size: 44, weight: 800, color: theme.ink, alpha: 0.85 })
    roundRect(ctx, 90, 736, 80, 8, 4, theme.ink, 0.85)
    text(ctx, rest.length ? `${weekday},` : '', 90, 880, { size: 72, weight: 500, color: theme.ink, alpha: 0.9 })
    text(ctx, rest.join(', ') || input.dateLabel, 90, 1010, { size: 120, weight: 900, color: theme.ink, maxWidth: W - 180 })
    text(ctx, `${input.dayCount.toLocaleString('id-ID')} pesan hari itu`, 90, 1110, { size: 52, weight: 600, color: theme.ink, alpha: 0.85 })
    ctx.restore()
  }

  function drawHeader(alpha: number) {
    if (!input.otherName) {
      text(ctx, input.dateLabel, W / 2, 230, { size: 34, weight: 600, align: 'center', color: theme.ink, alpha: alpha * 0.8 })
      return
    }
    ctx.save()
    ctx.globalAlpha = alpha
    roundRect(ctx, SIDE, 170, W - SIDE * 2, 130, 65, '#fff', 0.14)
    ctx.fillStyle = 'rgba(255,255,255,0.9)'
    ctx.beginPath()
    ctx.arc(SIDE + 65, 235, 42, 0, Math.PI * 2)
    ctx.fill()
    text(ctx, [...input.otherName][0]?.toUpperCase() ?? '?', SIDE + 65, 251, { size: 44, weight: 800, align: 'center', color: '#c3428d' })
    text(ctx, input.otherName, SIDE + 130, 228, { size: 40, weight: 700, color: theme.ink, maxWidth: W - SIDE * 2 - 180 })
    text(ctx, input.dateLabel, SIDE + 130, 272, { size: 28, weight: 500, color: theme.ink, alpha: 0.75, maxWidth: W - SIDE * 2 - 180 })
    ctx.restore()
  }

  function drawChat(t: number, alpha: number) {
    // Stack height so far; the newest bubble grows in as it pops.
    let total = 0
    const visible: { it: Item; p: number; top: number }[] = []
    items.forEach((it, i) => {
      if (t < it.at) return
      const p = clamp01((t - it.at) / POP)
      const grow = easeOut(p)
      total += gapBefore(i) * grow
      visible.push({ it, p, top: total })
      total += it.h * grow
    })
    // Anchored to the bottom like a chat app: new bubbles push older ones up.
    const baseY = AREA_TOP + areaH - total

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, AREA_TOP - 40, W, AREA_BOTTOM - AREA_TOP + 40)
    ctx.clip()
    for (const { it, p, top } of visible) {
      const y = baseY + top
      if (y + it.h < AREA_TOP - 40) continue
      // Fade out as bubbles scroll under the header.
      const fade = clamp01((y + it.h - AREA_TOP + 40) / 220)
      drawBubble(it, y, alpha * fade * clamp01(p * 2), p)
    }
    ctx.restore()

    const typing = items.find((it) => it.typingFrom != null && t >= it.typingFrom && t < it.at)
    if (typing) {
      const ta = clamp01((t - typing.typingFrom!) / 0.2) * clamp01((typing.at - t) / 0.12)
      drawTyping(typing.out, t, alpha * ta)
    }
  }

  function drawEnd(t: number) {
    const a = easeOut((t - chatEnd - CHAT_FADE) / 0.8)
    if (a <= 0) return
    ctx.save()
    ctx.globalAlpha = a
    ctx.translate(0, (1 - a) * 40)
    const shown = items.length
    text(ctx, `${shown} dari ${input.dayCount.toLocaleString('id-ID')} pesan`, 90, 860, { size: 44, weight: 600, color: theme.ink, alpha: 0.8 })
    text(ctx, 'hari itu.', 90, 960, { size: 96, weight: 900, color: theme.ink })
    text(ctx, 'Masih ada', 90, 1100, { size: 96, weight: 900, color: theme.ink })
    text(ctx, 'banyak cerita lagi.', 90, 1210, { size: 96, weight: 900, color: theme.ink, maxWidth: W - 180 })
    text(ctx, input.pairLabel, 90, 1360, { size: 40, weight: 700, color: theme.ink, alpha: 0.85, maxWidth: W - 180 })
    ctx.restore()
  }

  return {
    duration,
    draw(t) {
      drawBackground(t)
      drawTitle(t)
      const chatIn = easeOut((t - (TITLE - 0.1)) / 0.6)
      const chatOut = easeOut((t - chatEnd) / CHAT_FADE)
      const chatAlpha = chatIn * (1 - chatOut)
      if (chatAlpha > 0) {
        drawHeader(chatAlpha)
        drawChat(t, chatAlpha)
      }
      drawEnd(t)
    },
  }
}
