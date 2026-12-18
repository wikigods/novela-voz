/** Dibuja un instante del vídeo. Lo usan igual el reproductor y la exportación: lo que ves es lo que descargas. */
import { cuesOf, type Cue } from './text'

export interface Look {
  fit: 'cover' | 'contain'
  every: number // segundos por imagen; 0 = repartir a lo largo del capítulo
  sub: { show: boolean; size: number; pos: 'bottom' | 'middle' | 'top'; bg: number; karaoke: boolean }
  wm: { text: string; opacity: number; size: number; x: number; y: number }
}
export interface SceneData {
  title: string
  novel: string
  images: ImageBitmap[]
  wmImage?: ImageBitmap
  look: Look
}
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export const FONT = '"Figtree Variable", "Segoe UI", system-ui, sans-serif'
const FADE = 0.8

export function imageAt(t: number, total: number, n: number, every: number): { a: number; b: number; mix: number } {
  if (n < 2) return { a: 0, b: 0, mix: 0 }
  const len = every || Math.max(1, total / n)
  const k = Math.floor(t / len)
  if (!every && k >= n) return { a: n - 1, b: n - 1, mix: 0 }
  const into = t - k * len
  const a = k % n
  // fundido al entrar cada imagen
  return k > 0 && into < FADE ? { a: (k - 1) % n, b: a, mix: into / FADE } : { a, b: a, mix: 0 }
}

export class Scene {
  private bases = new Map<string, OffscreenCanvas>()
  private cues = new Map<string, Cue[]>()
  private lastKey = ''
  lift = 0 // solo en pantallas pequeñas: sube el subtítulo mientras se ven los controles
  constructor(public data: SceneData) {}

  private base(i: number, W: number, H: number): OffscreenCanvas {
    const key = `${i}/${W}/${H}/${this.data.look.fit}`
    let c = this.bases.get(key)
    if (c) return c
    for (const k of this.bases.keys()) if (this.bases.size > 5) this.bases.delete(k)
    c = new OffscreenCanvas(W, H)
    const g = c.getContext('2d', { alpha: false })!
    g.imageSmoothingQuality = 'high'
    const img = this.data.images[i]
    if (img) {
      const put = (ctx: Ctx, w: number, h: number, mode: 'cover' | 'contain') => {
        const s = Math[mode === 'cover' ? 'max' : 'min'](w / img.width, h / img.height)
        ctx.drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s)
      }
      if (this.data.look.fit === 'contain') {
        // fondo desenfocado barato: reducir mucho y volver a ampliar
        const s = new OffscreenCanvas(32, 18)
        put(s.getContext('2d')!, 32, 18, 'cover')
        g.drawImage(s, 0, 0, W, H)
        g.fillStyle = 'rgba(0,0,0,.45)'
        g.fillRect(0, 0, W, H)
      }
      put(g, W, H, this.data.look.fit)
    } else this.titleCard(g, W, H)
    this.bases.set(key, c)
    return c
  }

  /** Portada cuando aún no hay imágenes. */
  private titleCard(g: Ctx, W: number, H: number) {
    const sky = g.createLinearGradient(0, 0, 0, H)
    sky.addColorStop(0, '#0d2136'); sky.addColorStop(0.62, '#17506b'); sky.addColorStop(1, '#0a1a29')
    g.fillStyle = sky
    g.fillRect(0, 0, W, H)
    g.textAlign = 'center'
    g.fillStyle = '#eaf6ff'
    let size = H * 0.085
    let lines: string[] = []
    for (; size > H * 0.04; size *= 0.88) {
      g.font = `650 ${size}px ${FONT}`
      lines = wrap(g, this.data.title, W * 0.76).map((l) => l.join(' '))
      if (lines.length <= 2) break
    }
    const y = H * 0.27
    lines.slice(0, 3).forEach((l, n) => g.fillText(l, W / 2, y + n * size * 1.15, W * 0.9))
    g.font = `500 ${H * 0.036}px ${FONT}`
    g.fillStyle = '#8fc6e0'
    g.fillText(this.data.novel, W / 2, y - size * 1.3, W * 0.8)
  }

  /** f: avance 0..1 dentro de la voz de la frase. Devuelve false si la imagen no cambió. */
  draw(ctx: Ctx, W: number, H: number, t: number, total: number, text: string, f: number, force = false): boolean {
    const { look } = this.data
    const im = imageAt(t, total, this.data.images.length, look.every)
    const mix = Math.round(im.mix * 24) / 24
    let cue: Cue | undefined
    let word = -1
    if (look.sub.show && text) {
      let cs = this.cues.get(text)
      if (!cs) {
        if (this.cues.size > 60) this.cues.clear()
        this.cues.set(text, (cs = cuesOf(text)))
      }
      cue = cs.find((c) => f < c.f1) ?? cs[cs.length - 1]
      if (cue && look.sub.karaoke) word = cue.words.findIndex((w) => f < w.f1)
    }
    const key = `${W}x${H}|${this.lift}|${im.a}|${im.b}|${mix}|${cue ? text + cue.f0 : ''}|${word}`
    if (!force && key === this.lastKey) return false
    this.lastKey = key
    ctx.globalAlpha = 1
    ctx.drawImage(this.base(im.a, W, H), 0, 0)
    if (mix > 0) {
      ctx.globalAlpha = mix
      ctx.drawImage(this.base(im.b, W, H), 0, 0)
      ctx.globalAlpha = 1
    }
    this.watermark(ctx, W, H)
    if (cue) this.subtitle(ctx, W, H, cue, word)
    return true
  }

  private watermark(ctx: Ctx, W: number, H: number) {
    const { wm } = this.data.look
    const img = this.data.wmImage
    if (!wm.opacity || (!img && !wm.text)) return
    const m = H * 0.035
    ctx.save()
    ctx.globalAlpha = wm.opacity
    if (img) {
      const s = Math.min((H * 0.18 * wm.size) / img.height, (W * 0.8) / img.width)
      const w = img.width * s, h = img.height * s
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, m + (W - 2 * m - w) * wm.x, m + (H - 2 * m - h) * wm.y, w, h)
    } else {
      let size = H * 0.042 * wm.size
      ctx.font = `650 ${size}px ${FONT}`
      const max = W - 2 * m
      let w = ctx.measureText(wm.text).width
      if (w > max) { size *= max / w; ctx.font = `650 ${size}px ${FONT}`; w = max }
      ctx.textBaseline = 'top'
      ctx.textAlign = 'left'
      ctx.shadowColor = 'rgba(0,0,0,.7)'
      ctx.shadowBlur = size * 0.22
      ctx.fillStyle = '#fff'
      ctx.fillText(wm.text, m + (W - 2 * m - w) * wm.x, m + (H - 2 * m - size) * wm.y)
    }
    ctx.restore()
  }

  private subtitle(ctx: Ctx, W: number, H: number, cue: Cue, word: number) {
    const { sub } = this.data.look
    const size = H * 0.046 * sub.size
    ctx.save()
    ctx.font = `500 ${size}px ${FONT}`
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    const lines = wrap(ctx, cue.words.map((w) => w.text).join(' '), W * 0.84)
    const lh = size * 1.42, pad = size * 0.5
    const hTotal = lines.length * lh
    const top = sub.pos === 'top' ? H * 0.07 : sub.pos === 'middle' ? (H - hTotal) / 2 : H * (0.875 - this.lift) - hTotal
    const space = ctx.measureText(' ').width
    let n = 0
    lines.forEach((l, k) => {
      const w = ctx.measureText(l.join(' ')).width
      let x = (W - w) / 2
      const y = Math.round(top + k * lh)
      if (sub.bg > 0) {
        ctx.fillStyle = `rgba(8,12,16,${sub.bg})`
        ctx.beginPath()
        ctx.roundRect(x - pad, y, w + pad * 2, Math.round(top + (k + 1) * lh) - y, size * 0.09)
        ctx.fill()
      }
      for (const s of l) {
        if (sub.bg < 0.35) {
          ctx.strokeStyle = 'rgba(0,0,0,.85)'
          ctx.lineWidth = size * 0.14
          ctx.lineJoin = 'round'
          ctx.strokeText(s, x, y + lh * 0.7)
        }
        ctx.fillStyle = n === word ? '#59cbff' : '#fff'
        ctx.fillText(s, x, y + lh * 0.7)
        x += ctx.measureText(s).width + space
        n++
      }
    })
    ctx.restore()
  }
}

/** Líneas equilibradas; devuelve las palabras de cada una. */
function wrap(ctx: Ctx, text: string, max: number): string[][] {
  const full = ctx.measureText(text).width
  const limit = full <= max ? max : Math.min(max, (full / Math.ceil(full / max)) * 1.12)
  const lines: string[][] = [[]]
  for (const w of text.split(' ')) {
    const l = lines[lines.length - 1]
    if (l.length && ctx.measureText([...l, w].join(' ')).width > limit) lines.push([w])
    else l.push(w)
  }
  return lines
}
