// Canvas helpers for the shareable Wrapped images. Everything is laid out in
// units of the canvas width (u = w / 1080) so story and feed sizes share code.

export type Ctx = CanvasRenderingContext2D

const FAMILY =
  '"Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Emoji", sans-serif'

/** Weights used by the slides; loaded before drawing so the first render is right. */
export async function loadFonts() {
  await Promise.all([400, 500, 700, 800, 900].map((w) => document.fonts.load(`${w} 64px "Inter Variable"`)))
}

export function setFont(ctx: Ctx, size: number, weight = 700) {
  ctx.font = `${weight} ${Math.round(size)}px ${FAMILY}`
}

interface TextOpts {
  size: number
  weight?: number
  color?: string
  align?: CanvasTextAlign
  baseline?: CanvasTextBaseline
  /** Shrinks the font until the text fits. */
  maxWidth?: number
  alpha?: number
}

/** Draws one line; returns the font size actually used. */
export function text(ctx: Ctx, s: string, x: number, y: number, o: TextOpts): number {
  let size = o.size
  setFont(ctx, size, o.weight)
  if (o.maxWidth) {
    while (size > 10 && ctx.measureText(s).width > o.maxWidth) {
      size *= 0.95
      setFont(ctx, size, o.weight)
    }
  }
  ctx.save()
  ctx.fillStyle = o.color ?? '#fff'
  ctx.globalAlpha = o.alpha ?? 1
  ctx.textAlign = o.align ?? 'left'
  ctx.textBaseline = o.baseline ?? 'alphabetic'
  ctx.fillText(s, x, y)
  ctx.restore()
  return size
}

/** Splits s into lines no wider than maxWidth at the current font; long words break. */
export function wrapLines(ctx: Ctx, s: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const para of s.split('\n')) {
    let line = ''
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (ctx.measureText(next).width <= maxWidth) {
        line = next
        continue
      }
      if (line) lines.push(line)
      // A single word wider than the line is cut by characters.
      line = ''
      for (const ch of word) {
        if (ctx.measureText(line + ch).width > maxWidth && line) {
          lines.push(line)
          line = ''
        }
        line += ch
      }
    }
    lines.push(line)
  }
  return lines
}

/** Word-wraps s into maxWidth; returns the y below the last line. */
export function paragraph(ctx: Ctx, s: string, x: number, y: number, maxWidth: number, o: TextOpts & { lineHeight: number }) {
  setFont(ctx, o.size, o.weight)
  const lines: string[] = []
  let line = ''
  for (const word of s.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  lines.forEach((l, i) => text(ctx, l, x, y + i * o.lineHeight, o))
  return y + lines.length * o.lineHeight
}

let grain: HTMLCanvasElement | null = null

/** Diagonal gradient, soft colour blobs and a fine film grain. */
export function background(ctx: Ctx, w: number, h: number, stops: string[], blobs: [number, number, number, string][] = []) {
  const g = ctx.createLinearGradient(0, 0, w * 0.6, h)
  stops.forEach((c, i) => g.addColorStop(i / Math.max(1, stops.length - 1), c))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)

  for (const [fx, fy, fr, color] of blobs) {
    const r = fr * w
    const rg = ctx.createRadialGradient(fx * w, fy * h, 0, fx * w, fy * h, r)
    rg.addColorStop(0, color)
    rg.addColorStop(1, 'transparent')
    ctx.fillStyle = rg
    ctx.fillRect(0, 0, w, h)
  }

  if (!grain) {
    grain = document.createElement('canvas')
    grain.width = grain.height = 160
    const gc = grain.getContext('2d')!
    const img = gc.createImageData(160, 160)
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v
      img.data[i + 3] = 255
    }
    gc.putImageData(img, 0, 0)
  }
  ctx.save()
  ctx.globalAlpha = 0.05
  ctx.globalCompositeOperation = 'overlay'
  ctx.fillStyle = ctx.createPattern(grain, 'repeat')!
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
}

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, alpha = 1) {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fill()
  ctx.restore()
}

/** Sparse twinkling dots, for the night-time slide. */
export function stars(ctx: Ctx, w: number, h: number, n: number, seed = 7) {
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  ctx.save()
  ctx.fillStyle = '#fff'
  for (let i = 0; i < n; i++) {
    ctx.globalAlpha = 0.15 + rnd() * 0.6
    ctx.beginPath()
    ctx.arc(rnd() * w, rnd() * h * 0.7, (0.6 + rnd() * 1.8) * (w / 1080), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
