import { day, longDay, num, pct } from '../stats/format'
import { background, paragraph, roundRect, stars, text, type Ctx } from './draw'

export type Format = 'story' | 'feed'
export const SIZES: Record<Format, [number, number]> = { story: [1080, 1920], feed: [1080, 1350] }

export interface Person {
  name: string
  messages: number
  words: number
  starts: number
  fastPct: number | null
}

/** Everything the slides show, already in display form (names, zone). */
export interface WrappedData {
  a: Person
  b: Person
  total: number
  words: number
  firstDay: string
  lastDay: string
  days: number
  activeDays: number
  streak: { days: number; from: string; to: string }
  busiest: { day: string; count: number }
  hours: number[]
  emoji: { key: string; count: number }[]
  zone: string
}

export interface Slide {
  id: string
  label: string
  draw: (ctx: Ctx, w: number, h: number, d: WrappedData) => void
}

const INK = '#1d1033'
const hh = (h: number) => `${String(h).padStart(2, '0')}.00`
const pair = (d: WrappedData) => `${d.a.name} & ${d.b.name}`
const range = (d: WrappedData) => `${day(d.firstDay)} – ${day(d.lastDay)}`

/**
 * Shared frame: a small kicker on top and the couple + date range at the
 * bottom. Story keeps clear of Instagram's own top/bottom overlays.
 */
function frame(ctx: Ctx, w: number, h: number, d: WrappedData, kicker: string, color = '#fff') {
  const u = w / 1080
  const top = h > w * 1.5 ? h * 0.11 : h * 0.08
  const bottom = h > w * 1.5 ? h * 0.9 : h * 0.93
  text(ctx, kicker.toUpperCase(), 90 * u, top, { size: 30 * u, weight: 700, color, alpha: 0.75 })
  roundRect(ctx, 90 * u, top + 26 * u, 64 * u, 6 * u, 3 * u, color, 0.75)
  text(ctx, pair(d), 90 * u, bottom, { size: 32 * u, weight: 700, color, maxWidth: 600 * u })
  text(ctx, range(d), w - 90 * u, bottom, { size: 28 * u, weight: 500, color, align: 'right', alpha: 0.7 })
  return { u, top, bottom, left: 90 * u, right: w - 90 * u, width: w - 180 * u }
}

/** Vertical position as a share of the space between kicker and footer. */
const at = (f: { top: number; bottom: number }, t: number) => f.top + (f.bottom - f.top) * t

export const SLIDES: Slide[] = [
  {
    id: 'cover',
    label: 'Sampul',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#ff9a8b', '#ff6a88', '#c3428d'], [
        [0.9, 0.12, 0.7, 'rgba(255,214,165,0.65)'],
        [0.05, 0.85, 0.8, 'rgba(120,40,160,0.45)'],
      ])
      const f = frame(ctx, w, h, d, 'Wrapped · obrolan kita')
      const { u } = f
      let y = at(f, 0.3)
      text(ctx, d.a.name, f.left, y, { size: 150 * u, weight: 900, maxWidth: f.width })
      y += 120 * u
      text(ctx, '&', f.left, y, { size: 100 * u, weight: 400, alpha: 0.85 })
      y += 150 * u
      text(ctx, d.b.name, f.left, y, { size: 150 * u, weight: 900, maxWidth: f.width })
      y += 140 * u
      paragraph(ctx, `${num(d.days)} hari, ${num(d.total)} pesan, satu obrolan yang belum selesai.`, f.left, y, f.width * 0.9, {
        size: 46 * u,
        weight: 500,
        lineHeight: 62 * u,
        alpha: 0.92,
      })
    },
  },
  {
    id: 'messages',
    label: 'Total pesan',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#1e1b4b', '#4c1d95', '#7c3aed'], [
        [0.85, 0.2, 0.6, 'rgba(236,72,153,0.45)'],
        [0.1, 0.9, 0.7, 'rgba(56,189,248,0.3)'],
      ])
      const f = frame(ctx, w, h, d, 'Total pesan')
      const { u } = f
      const y = at(f, 0.42)
      text(ctx, 'Kita sudah saling kirim', f.left, y - 230 * u, { size: 52 * u, weight: 500, alpha: 0.85 })
      text(ctx, num(d.total), f.left, y, { size: 260 * u, weight: 900, maxWidth: f.width })
      text(ctx, 'pesan', f.left, y + 110 * u, { size: 80 * u, weight: 800 })
      const perDay = Math.round(d.total / Math.max(1, d.activeDays))
      roundRect(ctx, f.left, y + 210 * u, f.width, 190 * u, 32 * u, '#fff', 0.1)
      text(ctx, `≈ ${num(perDay)} pesan setiap hari`, f.left + 44 * u, y + 290 * u, { size: 46 * u, weight: 700, maxWidth: f.width - 88 * u })
      text(ctx, `${num(d.words)} kata, kalau dihitung satu per satu`, f.left + 44 * u, y + 355 * u, {
        size: 34 * u,
        weight: 500,
        alpha: 0.75,
        maxWidth: f.width - 88 * u,
      })
    },
  },
  {
    id: 'streak',
    label: 'Streak',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#ff7e5f', '#feb47b', '#ffd194'], [
        [0.15, 0.15, 0.6, 'rgba(255,255,255,0.35)'],
        [0.95, 0.95, 0.8, 'rgba(255,94,98,0.45)'],
      ])
      const f = frame(ctx, w, h, d, 'Streak terpanjang', INK)
      const { u } = f
      const y = at(f, 0.45)
      text(ctx, num(d.streak.days), f.left - 10 * u, y, { size: 380 * u, weight: 900, color: INK, maxWidth: f.width })
      text(ctx, 'hari berturut-turut', f.left, y + 110 * u, { size: 72 * u, weight: 800, color: INK, maxWidth: f.width })
      const line =
        d.activeDays === d.days
          ? `Sejak ${day(d.firstDay)}, tidak pernah ada satu hari pun tanpa chat.`
          : `Dari ${day(d.streak.from)} sampai ${day(d.streak.to)}. Total ${num(d.activeDays)} dari ${num(d.days)} hari kita ngobrol.`
      paragraph(ctx, line, f.left, y + 220 * u, f.width * 0.92, { size: 44 * u, weight: 500, color: INK, lineHeight: 60 * u, alpha: 0.85 })
    },
  },
  {
    id: 'share',
    label: 'Paling cerewet',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#022c22', '#0f766e', '#14b8a6'], [
        [0.9, 0.1, 0.6, 'rgba(250,204,21,0.25)'],
        [0.1, 0.95, 0.7, 'rgba(16,185,129,0.45)'],
      ])
      const f = frame(ctx, w, h, d, 'Siapa paling cerewet?')
      const { u } = f
      const total = d.a.messages + d.b.messages || 1
      const pa = pct(d.a.messages, total)
      const pb = 100 - pa
      let y = at(f, 0.2)
      for (const [p, share, color] of [
        [d.a, pa, '#fde047'],
        [d.b, pb, '#fb7185'],
      ] as const) {
        text(ctx, `${share}%`, f.left, y + 170 * u, { size: 200 * u, weight: 900 })
        roundRect(ctx, f.left, y + 205 * u, 22 * u, 22 * u, 6 * u, color)
        text(ctx, `${p.name} · ${num(p.messages)} pesan`, f.left + 40 * u, y + 226 * u, { size: 40 * u, weight: 600, maxWidth: f.width - 40 * u })
        y += 330 * u
      }
      // Split bar with a 2px-at-1080 gap, rounded ends.
      const bw = f.width
      const gap = 6 * u
      const wa = (bw - gap) * (pa / 100)
      roundRect(ctx, f.left, y, wa, 34 * u, 17 * u, '#fde047')
      roundRect(ctx, f.left + wa + gap, y, bw - wa - gap, 34 * u, 17 * u, '#fb7185')
      y += 120 * u
      const starter = d.a.starts >= d.b.starts ? d.a : d.b
      paragraph(ctx, `${starter.name} lebih sering memulai obrolan duluan (${num(starter.starts)} kali).`, f.left, y, f.width, {
        size: 40 * u,
        weight: 500,
        lineHeight: 56 * u,
        alpha: 0.9,
      })
    },
  },
  {
    id: 'hours',
    label: 'Jam favorit',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#020617', '#0b1d3a', '#1e3a8a'], [
        [0.8, 0.15, 0.35, 'rgba(253,230,138,0.35)'],
        [0.2, 1, 0.8, 'rgba(59,130,246,0.35)'],
      ])
      stars(ctx, w, h, 90)
      // A moon to go with the night sky.
      ctx.save()
      ctx.fillStyle = '#fde68a'
      ctx.beginPath()
      ctx.arc(w * 0.8, h * 0.15, 46 * (w / 1080), 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      const f = frame(ctx, w, h, d, 'Jam favorit')
      const { u } = f
      const peak = d.hours.indexOf(Math.max(...d.hours))
      const y = at(f, 0.32)
      text(ctx, 'Paling sering ngobrol jam', f.left, y - 250 * u, { size: 48 * u, weight: 500, alpha: 0.85 })
      text(ctx, hh(peak), f.left - 8 * u, y, { size: 250 * u, weight: 900 })
      text(ctx, `sampai ${hh((peak + 1) % 24)} ${d.zone}`, f.left, y + 90 * u, { size: 52 * u, weight: 700, alpha: 0.9 })

      // 24 thin bars, peak highlighted.
      const chartTop = y + 200 * u
      const chartH = Math.min(380 * u, at(f, 0.93) - chartTop - 60 * u)
      const max = Math.max(...d.hours)
      const slot = f.width / 24
      const bar = Math.min(26 * u, slot * 0.62)
      d.hours.forEach((v, i) => {
        const bh = Math.max(6 * u, (v / max) * chartH)
        const x = f.left + i * slot + (slot - bar) / 2
        roundRect(ctx, x, chartTop + chartH - bh, bar, bh, Math.min(bar / 2, 8 * u), i === peak ? '#fde68a' : '#93c5fd', i === peak ? 1 : 0.55)
      })
      ;[0, 6, 12, 18].forEach((hr) =>
        text(ctx, hh(hr), f.left + hr * slot + slot / 2, chartTop + chartH + 50 * u, {
          size: 26 * u,
          weight: 600,
          align: 'center',
          alpha: 0.6,
        }),
      )
    },
  },
  {
    id: 'emoji',
    label: 'Emoji favorit',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#fde68a', '#fbcfe8', '#c4b5fd'], [
        [0.85, 0.2, 0.6, 'rgba(255,255,255,0.55)'],
        [0.1, 0.9, 0.6, 'rgba(244,114,182,0.4)'],
      ])
      const f = frame(ctx, w, h, d, 'Emoji paling sering', INK)
      const { u } = f
      const [top, ...rest] = d.emoji
      if (!top) return
      const y = at(f, 0.45)
      // Emoji glyphs hang well below the baseline, so the caption sits lower.
      text(ctx, top.key, w / 2, y - 40 * u, { size: 380 * u, weight: 400, align: 'center', color: INK })
      text(ctx, `dipakai ${num(top.count)} kali`, w / 2, y + 170 * u, { size: 56 * u, weight: 800, align: 'center', color: INK })
      const row = rest.slice(0, 4)
      const cell = f.width / Math.max(1, row.length)
      row.forEach((e, i) => {
        const cx = f.left + cell * i + cell / 2
        roundRect(ctx, cx - cell / 2 + 10 * u, y + 250 * u, cell - 20 * u, 220 * u, 36 * u, '#fff', 0.55)
        text(ctx, e.key, cx, y + 380 * u, { size: 100 * u, weight: 400, align: 'center', color: INK })
        text(ctx, num(e.count), cx, y + 440 * u, { size: 34 * u, weight: 700, align: 'center', color: INK, alpha: 0.75 })
      })
    },
  },
  {
    id: 'busiest',
    label: 'Hari paling ramai',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#111827', '#7f1d1d', '#ef4444'], [
        [0.9, 0.85, 0.7, 'rgba(251,146,60,0.5)'],
        [0.1, 0.1, 0.6, 'rgba(236,72,153,0.3)'],
      ])
      const f = frame(ctx, w, h, d, 'Hari paling ramai')
      const { u } = f
      const y = at(f, 0.45)
      text(ctx, num(d.busiest.count), f.left - 8 * u, y, { size: 340 * u, weight: 900, maxWidth: f.width })
      text(ctx, 'pesan dalam sehari', f.left, y + 100 * u, { size: 70 * u, weight: 800, maxWidth: f.width })
      paragraph(ctx, `${longDay(d.busiest.day)}. Entah lagi seru, lagi kangen, atau lagi berantem.`, f.left, y + 210 * u, f.width * 0.95, {
        size: 44 * u,
        weight: 500,
        lineHeight: 60 * u,
        alpha: 0.88,
      })
    },
  },
  {
    id: 'summary',
    label: 'Ringkasan',
    draw(ctx, w, h, d) {
      background(ctx, w, h, ['#0b0f1a', '#1a1033', '#2b1340'], [
        [0.9, 0.05, 0.6, 'rgba(255,106,136,0.45)'],
        [0.05, 0.95, 0.7, 'rgba(124,58,237,0.4)'],
      ])
      const f = frame(ctx, w, h, d, 'Ringkasan')
      const { u } = f
      const story = h > w * 1.5
      let y = at(f, story ? 0.1 : 0.06)
      text(ctx, d.a.name, f.left, y + 80 * u, { size: 92 * u, weight: 900, maxWidth: f.width })
      text(ctx, `& ${d.b.name}`, f.left, y + 180 * u, { size: 92 * u, weight: 900, maxWidth: f.width })
      y += story ? 270 * u : 230 * u

      const peak = d.hours.indexOf(Math.max(...d.hours))
      const tiles: [string, string][] = [
        [num(d.total), 'pesan'],
        [`${num(d.streak.days)} hari`, d.activeDays === d.days ? 'tanpa absen' : 'streak terpanjang'],
        [num(Math.round(d.total / Math.max(1, d.activeDays))), 'pesan per hari'],
        [hh(peak), `jam favorit (${d.zone})`],
        [num(d.busiest.count), 'pesan di hari teramai'],
        [d.emoji[0]?.key ?? '–', 'emoji favorit'],
      ]
      const gap = 24 * u
      const cols = 2
      const tw = (f.width - gap) / cols
      const th = story ? 230 * u : 170 * u
      tiles.forEach(([v, l], i) => {
        const x = f.left + (i % cols) * (tw + gap)
        const ty = y + Math.floor(i / cols) * (th + gap)
        roundRect(ctx, x, ty, tw, th, 30 * u, '#fff', 0.08)
        text(ctx, v, x + 36 * u, ty + th * 0.55, { size: (story ? 84 : 70) * u, weight: 800, maxWidth: tw - 72 * u })
        text(ctx, l, x + 36 * u, ty + th * 0.55 + 52 * u, { size: 30 * u, weight: 500, alpha: 0.7, maxWidth: tw - 72 * u })
      })
      y += 3 * (th + gap) + 30 * u

      const total = d.a.messages + d.b.messages || 1
      const pa = pct(d.a.messages, total)
      const wa = (f.width - 6 * u) * (pa / 100)
      roundRect(ctx, f.left, y, wa, 26 * u, 13 * u, '#fde047')
      roundRect(ctx, f.left + wa + 6 * u, y, f.width - wa - 6 * u, 26 * u, 13 * u, '#fb7185')
      text(ctx, `${d.a.name} ${pa}%`, f.left, y + 80 * u, { size: 34 * u, weight: 700, maxWidth: f.width / 2 - 10 * u })
      text(ctx, `${100 - pa}% ${d.b.name}`, f.right, y + 80 * u, { size: 34 * u, weight: 700, align: 'right', maxWidth: f.width / 2 - 10 * u })
    },
  },
]
