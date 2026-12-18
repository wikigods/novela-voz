/** Limpieza del texto, separación en capítulos, frases para la voz y subtítulos. */

export interface Segment {
  i: number
  start: number // posición en el texto del capítulo
  end: number
  text: string
  para: number
  pause: number // silencio posterior, en segundos
  scene: boolean // empieza escena nueva (*** en el texto)
  key: string
}
export interface Word { text: string; f0: number; f1: number }
export interface Cue { f0: number; f1: number; words: Word[] }

/**
 * Deja texto plano. La protección real contra XSS es que la página nunca interpreta el texto como HTML
 * (siempre textContent) más la CSP; esto además evita que la voz lea etiquetas o caracteres invisibles.
 */
export function cleanText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/<(script|style|iframe|object|svg)\b[\s\S]{0,200000}?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li)\s*>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-z][^<>]{0,2000}>/gi, '')
    // controles, caracteres de ancho cero y los que invierten la dirección del texto
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/[\t\u00A0\u2000-\u200A\u202F\u3000]/g, ' ')
    .replace(/[\u2028\u2029]/g, '\n')
    .replace(/ {2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .normalize('NFC')
    .trim()
}

export const cleanLine = (s: string, max = 120) => cleanText(s).replace(/\s+/g, ' ').slice(0, max).trim()

const HEADING =
  /^(cap[ií]tulo|cap\.|chapter|pr[oó]logo|ep[ií]logo|interludio|parte|volumen)(\s+[\p{L}\d]+)?(\s*[:.\-–—].{0,90}|\s.{0,60})?$/iu

/** Separa una novela pegada entera en capítulos según sus encabezados. */
export function splitChapters(text: string): { title: string; text: string }[] {
  const out: { title: string; lines: string[] }[] = []
  let cur = { title: '', lines: [] as string[] }
  for (const line of text.split('\n')) {
    if (line.length < 110 && HEADING.test(line.trim()) && !/[,;]$/.test(line)) {
      const empty = cur.lines.join('').trim() === ''
      if (!empty) out.push(cur)
      // "Parte I" seguida de "Capítulo 1": se unen en un solo título
      cur = { title: empty && cur.title ? `${cur.title} · ${line.trim()}` : line.trim(), lines: [] }
    } else cur.lines.push(line)
  }
  if (cur.lines.join('').trim()) out.push(cur)
  return out.map((c) => ({ title: c.title.slice(0, 120), text: c.lines.join('\n').trim() }))
}

function hash(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

const ABBR = /(?:^|[\s(«"“¿¡—-])(?:sr|sra|srta|srs|dr|dra|lic|ing|prof|profa|d|dña|ud|uds|vd|st|sta|sto|av|etc|p|pág|cap|núm|no|vol|ej|[a-zñáéíóú])\.$/i
const SCENE = /^[\s*\-–—_~#·•=+◆◇★☆.]+$/u
const MAX = 220

/** Corta un tramo [a,b) en frases aptas para la voz. */
function sentences(t: string, a: number, b: number): [number, number][] {
  const cuts: [number, number][] = []
  let s = a
  const re = /[.!?…]+["»”’')\]]*(?=\s)/g
  re.lastIndex = a
  for (let m; (m = re.exec(t)) && m.index < b; ) {
    const e = m.index + m[0].length
    if (m[0][0] === '.' && m[0].length === 1 && ABBR.test(t.slice(Math.max(s, e - 8), e))) continue
    // "¡No! —gritó": la acotación sigue dentro de la misma frase
    if (/^\s+[—–-]?\p{Ll}/u.test(t.slice(e, e + 4))) continue
    cuts.push([s, e])
    s = e
  }
  if (s < b) cuts.push([s, b])
  // Frases largas: se parten en la mejor pausa disponible.
  const parts: [number, number][] = []
  for (let [x, y] of cuts) {
    while (y - x > MAX) {
      const w = t.slice(x, x + MAX)
      let k = -1
      for (const p of [/[;:](?=\s)/g, /,(?=\s)/g, /\s(?=[—–])/g, /\s(?=(?:y|e|o|pero|que|porque|aunque|mientras|cuando)\s)/g, /\s/g]) {
        for (const m of w.matchAll(p)) if (m.index! > 70) k = m.index! + 1
        if (k > 0) break
      }
      if (k < 0) k = MAX
      parts.push([x, x + k])
      x += k
    }
    parts.push([x, y])
  }
  // Frases muy cortas ("—Sí.") suenan mejor junto a su vecina.
  const merged: [number, number][] = []
  for (const p of parts) {
    const prev = merged[merged.length - 1]
    if (prev && (prev[1] - prev[0] < 30 || p[1] - p[0] < 14) && p[1] - prev[0] <= 200) prev[1] = p[1]
    else merged.push([...p])
  }
  return merged
}

export function segment(text: string): Segment[] {
  const out: Segment[] = []
  let para = 0
  let scene = false
  const re = /[^\n]+/g
  for (let m; (m = re.exec(text)); ) {
    if (SCENE.test(m[0])) {
      if (out.length) out[out.length - 1].pause = 1.4
      scene = true
      continue
    }
    for (const [a, b] of sentences(text, m.index, m.index + m[0].length)) {
      const raw = text.slice(a, b)
      const t = raw.trim()
      if (!t) continue
      const start = a + raw.indexOf(t)
      out.push({ i: out.length, start, end: start + t.length, text: t, para, pause: /[,;:]$/.test(t) ? 0.12 : 0.26, scene, key: hash(t) })
      scene = false
    }
    if (out.length) out[out.length - 1].pause = 0.55
    para++
  }
  return out
}

const weight = (w: string) =>
  1 + w.replace(/[^\p{L}\p{N}]/gu, '').length + (w.match(/\d/g)?.length ?? 0) * 4 + (/[.!?…]["»”)]*$/.test(w) ? 6 : /[,;:]$/.test(w) ? 3 : 0)

/** Reparte una frase en subtítulos de hasta dos líneas, con el momento aproximado de cada palabra. */
export function cuesOf(text: string): Cue[] {
  const words = text.split(/\s+/).filter(Boolean)
  const ws = words.map(weight)
  const total = ws.reduce((a, b) => a + b, 0) || 1
  const target = text.length / Math.ceil(text.length / 78)
  const cues: Cue[] = []
  let cur: Word[] = []
  let len = 0
  let acc = 0
  words.forEach((w, i) => {
    const f0 = acc / total
    acc += ws[i]
    cur.push({ text: w, f0, f1: acc / total })
    len += w.length + 1
    const last = i === words.length - 1
    const rest = words.slice(i + 1).join(' ').length
    if (!last && rest < 16) return // que no quede una palabra suelta en pantalla
    if (last || len >= target || (len > target * 0.7 && /[,;:.!?…]$/.test(w))) {
      cues.push({ f0: cur[0].f0, f1: acc / total, words: cur })
      cur = []
      len = 0
    }
  })
  return cues
}

export function fmtTime(s: number): string {
  s = Math.max(0, Math.floor(s || 0))
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return (h ? `${h}:` : '') + `${p(m)}:${p(s % 60)}`
}
