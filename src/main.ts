import 'bootstrap/dist/css/bootstrap.min.css'
import 'bootstrap-icons/font/bootstrap-icons.min.css'
import '@fontsource-variable/figtree/wght.css'
import '@fontsource-variable/literata/wght.css'
import { Modal, Offcanvas, Toast } from 'bootstrap'
import ExportWorker from './export.worker?worker'
import type { Job } from './export.worker'
import * as db from './db'
import type { Chapter, Img } from './db'
import { Narrator } from './narrator'
import { createPlayer } from './player'
import { Scene, type Look } from './scene'
import { cleanLine, cleanText, fmtTime, splitChapters } from './text'
import { VoicePool } from './tts'
import './styles.css'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => $<HTMLInputElement>(id)
// SEGURIDAD: todo texto del usuario entra por textContent o .value; en este proyecto no se usa innerHTML.
const h = (tag: string, props: object = {}, ...kids: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...kids)
  return e
}

// ——— localStorage: ajustes y minuto exacto de cada capítulo ———
const load = <T>(k: string, def: T): T => {
  try { return { ...def, ...JSON.parse(localStorage.getItem('nv:' + k) || '{}') } } catch { return def }
}
const save = (k: string, v: unknown) => { try { localStorage.setItem('nv:' + k, JSON.stringify(v)) } catch { /* lleno o bloqueado */ } }
interface Pos { c: number; off: number; t: number; d: number }

const num = (v: unknown, a: number, b: number, def: number) => (typeof v === 'number' && v >= a && v <= b ? v : def)
function loadLook(): Look {
  const l = load<any>('look', {}), s = l.sub ?? {}, w = l.wm ?? {}
  return {
    fit: l.fit === 'contain' ? 'contain' : 'cover',
    every: num(l.every, 0, 3600, 0),
    sub: {
      show: s.show !== false, size: num(s.size, 0.6, 1.8, 1), bg: num(s.bg, 0, 1, 0.75), karaoke: s.karaoke !== false,
      pos: ['bottom', 'middle', 'top'].includes(s.pos) ? s.pos : 'bottom',
    },
    wm: { text: cleanLine(String(w.text ?? ''), 80), opacity: num(w.opacity, 0.05, 1, 0.5), size: num(w.size, 0.5, 3, 1), x: num(w.x, 0, 1, 1), y: num(w.y, 0, 1, 0) },
  }
}
const look = loadLook()
const prefs = load('prefs', { last: '', rate: 1, volume: 1, follow: true, quality: '1080', fps: '0', theme: 'dark' })
const savePrefs = () => save('prefs', prefs)

// ——— estado ———
let chapters: Chapter[] = []
let images: Img[] = []
const bitmaps = new Map<string, ImageBitmap>()
const pool = new VoicePool()
const narrator = new Narrator(pool)
const scene = () => new Scene({
  title: narrator.chapter?.title ?? '',
  novel: narrator.chapter?.novel ?? '',
  images: chapterImages().map((i) => bitmaps.get(i.id)!).filter(Boolean),
  wmImage: bitmaps.get('marca'),
  look,
})
const chapterImages = () => images.filter((i) => i.novel === narrator.chapter?.novel && i.id !== 'marca')

const toast = Toast.getOrCreateInstance($('aviso'), { delay: 6000 })
const notify = (msg: string) => { $('aviso-texto').textContent = msg; toast.show() }
function confirmar(title: string, text: string, yes: string): Promise<boolean> {
  $('conf-t').textContent = title
  $('conf-texto').textContent = text
  $('conf-si').textContent = yes
  const m = Modal.getOrCreateInstance($('confirmar'))
  return new Promise((res) => {
    let ok = false
    $('conf-si').onclick = () => { ok = true; m.hide() }
    $('confirmar').addEventListener('hidden.bs.modal', () => res(ok), { once: true })
    m.show()
  })
}

// ——— reproductor ———
const player = createPlayer($('reproductor'), narrator, scene())
player.vjs.volume(num(prefs.volume, 0, 1, 1))
player.vjs.playbackRate(num(prefs.rate, 0.5, 2, 1))
player.vjs.on('volumechange', () => { prefs.volume = player.vjs.volume(); savePrefs() })
player.vjs.on('ratechange', () => { prefs.rate = player.vjs.playbackRate(); savePrefs() })
const ccButton = document.querySelector('.nv-cc')!
const refreshScene = () => {
  player.setScene(scene())
  ccButton.classList.toggle('on', look.sub.show)
  ccButton.setAttribute('aria-pressed', String(look.sub.show))
}

// ——— posición guardada ———
const posOf = (id: string) => load<Pos>('pos:' + id, { c: 0, off: 0, t: 0, d: 0 })
let lastSaved = 0
function savePos(force = false) {
  const p = narrator.position()
  if (!narrator.chapter || !p || (!force && Date.now() - lastSaved < 2000)) return
  lastSaved = Date.now()
  save('pos:' + narrator.chapter.id, p)
  const el = document.querySelector<HTMLElement>(`.nv-item[data-id="${CSS.escape(narrator.chapter.id)}"]`)
  if (el) paintProgress(el, p)
}
narrator.addEventListener('timeupdate', () => savePos())
for (const ev of ['pause', 'seeked', 'ended']) narrator.addEventListener(ev, () => savePos(true))
addEventListener('pagehide', () => savePos(true))
document.addEventListener('visibilitychange', () => document.hidden && savePos(true))

// ——— biblioteca ———
function paintProgress(el: HTMLElement, p: Pos) {
  el.querySelector('small')!.textContent = p.d ? `${fmtTime(p.t)} de ${fmtTime(p.d)}` : 'Sin empezar'
  el.querySelector('i')!.style.setProperty('--p', `${p.d ? (p.t / p.d) * 100 : 0}%`)
}
function renderList() {
  const groups = new Map<string, Chapter[]>()
  for (const c of chapters) groups.set(c.novel, [...(groups.get(c.novel) ?? []), c])
  $('lista').replaceChildren(...[...groups].flatMap(([novel, cs]) => [
    h('h3', { textContent: novel }),
    ...cs.map((c) => {
      const b = h('button', { type: 'button', className: 'nv-item' }, h('b', { textContent: c.title }), h('small'), h('i'))
      b.dataset.id = c.id
      if (c.id === narrator.chapter?.id) b.setAttribute('aria-current', 'true')
      paintProgress(b, posOf(c.id))
      b.onclick = () => { Offcanvas.getInstance($('biblioteca'))?.hide(); void openChapter(c) }
      return b
    }),
  ]))
  $('novelas').replaceChildren(...[...groups.keys()].map((n) => h('option', { value: n })))
  $('vacio').hidden = chapters.length > 0
  $('sala').hidden = $('ajustes').hidden = chapters.length === 0
}
async function openChapter(c: Chapter, play = false) {
  if (exporting && !(await confirmar('Hay una descarga en curso', 'Si cambias de capítulo se cancelará la descarga.', 'Cambiar de capítulo'))) return
  exporting?.abort()
  savePos(true)
  const p = posOf(c.id)
  await narrator.load(c, p)
  if (narrator.chapter?.id !== c.id) return
  prefs.last = c.id
  savePrefs()
  $('titulo').textContent = c.title
  $('novela').textContent = c.novel
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: c.title, album: c.novel })
  renderList()
  renderText()
  renderImages()
  refreshScene()
  if (play) narrator.play()
}

// ——— texto de lectura ———
let spans: HTMLElement[] = []
let active = -1
function renderText() {
  const frag = document.createDocumentFragment()
  spans = []
  active = -1
  let para = -1
  let p!: HTMLElement
  for (const s of narrator.segs) {
    if (s.para !== para) {
      if (s.scene && s.i) frag.append(h('hr'))
      frag.append((p = h('p')))
      para = s.para
    } else p.append(' ')
    const el = h('span', { textContent: s.text })
    el.dataset.i = String(s.i)
    spans.push(el)
    p.append(el)
  }
  $('lectura').replaceChildren(frag)
  mark(true)
}
function mark(force = false) {
  if (narrator.idx === active && !force) return
  spans[active]?.classList.remove('on')
  active = narrator.idx
  const el = spans[active]
  if (!el) return
  el.classList.add('on')
  if (!input('seguir').checked) return
  const box = $('lectura')
  const go = () => {
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect()
    if (force || a.top < b.top + 30 || a.bottom > b.bottom - 60) box.scrollTop += a.top - b.top - box.clientHeight * 0.3
  }
  go()
  if (force) requestAnimationFrame(go) // los párrafos fuera de pantalla se miden al acercarse
}
for (const ev of ['timeupdate', 'playing', 'seeked']) narrator.addEventListener(ev, () => mark())
$('lectura').addEventListener('click', (e) => {
  const i = (e.target as HTMLElement).dataset?.i
  if (i === undefined || String(getSelection())) return
  narrator.seekSegment(+i)
  narrator.play()
})
input('seguir').checked = prefs.follow !== false
input('seguir').onchange = () => { prefs.follow = input('seguir').checked; savePrefs(); mark(true) }

// ——— editor ———
let editing: Chapter | undefined
let files: { title: string; text: string }[] = []
const modal = Modal.getOrCreateInstance($('editor'))
function openEditor(c?: Chapter) {
  editing = c
  files = []
  $('editor-t').textContent = c ? 'Editar capítulo' : 'Añadir texto'
  $('ed-guardar').textContent = c ? 'Guardar cambios' : 'Guardar y escuchar'
  input('ed-novela').value = c?.novel ?? narrator.chapter?.novel ?? ''
  input('ed-titulo').value = c?.title ?? ''
  input('ed-texto').value = c?.text ?? ''
  input('ed-separar').checked = true
  count()
  modal.show()
}
let parts: { title: string; text: string }[] = []
function count() {
  const text = cleanText(input('ed-texto').value)
  const chars = files.length ? files.reduce((n, f) => n + f.text.length, 0) : text.length
  const n = new Intl.NumberFormat('es-MX').format(chars)
  $('ed-cuenta').textContent = files.length
    ? `${files.length} archivos, ${n} letras. Cada archivo será un capítulo.`
    : chars ? `${n} letras, unos ${Math.max(1, Math.round((chars * 0.066) / 60))} min de audio` : ''
  parts = editing || files.length ? [] : splitChapters(text)
  $('ed-sep-caja').hidden = parts.length < 2
  $('ed-sep-texto').textContent = `Separar en ${parts.length} capítulos según sus títulos`
}
let countTimer = 0
$('ed-texto').addEventListener('input', () => { files = []; clearTimeout(countTimer); countTimer = window.setTimeout(count, 250) })
$('nuevo').onclick = $('nuevo2').onclick = () => { Offcanvas.getInstance($('biblioteca'))?.hide(); openEditor() }
$('editar').onclick = () => openEditor(narrator.chapter)
$('editor').addEventListener('shown.bs.modal', () => $('ed-texto').focus())

async function readText(f: File): Promise<string> {
  const buf = await f.arrayBuffer()
  const b = new Uint8Array(buf)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { return new TextDecoder('windows-1252').decode(buf) }
}
async function openFiles(list: File[]) {
  list = list.filter((f) => /\.(txt|md)$/i.test(f.name) || f.type === 'text/plain')
  if (!list.length) return notify('Solo se pueden abrir archivos de texto .txt')
  if (list.some((f) => f.size > 30e6)) return notify('Ese archivo supera los 30 MB de texto')
  list.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))
  const read = (await Promise.all(list.map(async (f) => ({ title: cleanLine(f.name.replace(/\.\w+$/, '')), text: cleanText(await readText(f)) })))).filter((x) => x.text)
  if (!read.length) return notify('Los archivos están vacíos')
  if (read.length === 1 || editing) {
    files = []
    input('ed-texto').value = read.map((r) => r.text).join('\n\n')
    if (!input('ed-titulo').value) input('ed-titulo').value = read[0].title
  } else {
    files = read
    input('ed-texto').value = read.map((r) => r.title).join('\n')
  }
  count()
}
input('ed-archivo').onchange = async () => { await openFiles([...input('ed-archivo').files!]); input('ed-archivo').value = '' }
const body = $('editor').querySelector<HTMLElement>('.modal-body')!
body.addEventListener('dragover', (e) => { e.preventDefault(); body.classList.add('drop') })
body.addEventListener('dragleave', () => body.classList.remove('drop'))
body.addEventListener('drop', (e) => {
  body.classList.remove('drop')
  if (e.dataTransfer?.files.length) { e.preventDefault(); void openFiles([...e.dataTransfer.files]) }
})

$('ed-guardar').onclick = async () => {
  count()
  const novel = cleanLine(input('ed-novela').value) || 'Mi novela'
  const title = cleanLine(input('ed-titulo').value)
  const text = cleanText(input('ed-texto').value)
  if (!/[\p{L}\p{N}]/u.test(text)) { notify('Pega primero el texto del capítulo'); return $('ed-texto').focus() }
  try {
    if (editing) {
      if (exporting) return notify('Espera a que termine la descarga o cancélala antes de editar')
      const c: Chapter = { ...editing, novel, title: title || editing.title, text }
      await db.put('chapters', c)
      chapters = chapters.map((x) => (x.id === c.id ? c : x))
      modal.hide()
      await openChapter(c)
      await db.clearAudio(c.id, new Set(narrator.segs.map((s) => s.key))) // solo se conserva el audio de lo que no cambió
      return
    }
    const here = chapters.filter((c) => c.novel === novel).length
    const items = files.length ? files : parts.length > 1 && input('ed-separar').checked ? parts : [{ title, text }]
    const now = Date.now()
    const added: Chapter[] = items.map((x, i) => ({
      id: crypto.randomUUID(), novel, title: x.title || (i === 0 && title) || (items.length > 1 && i === 0 ? 'Inicio' : `Capítulo ${here + i + 1}`), text: x.text, order: now + i / 1000,
    }))
    await db.put('chapters', ...added)
    void navigator.storage?.persist?.().catch(() => {})
    chapters.push(...added)
    modal.hide()
    await openChapter(added[0], true)
  } catch (e) {
    notify(`No se pudo guardar el texto: ${(e as Error)?.message ?? e}`)
  }
}

$('borrar').onclick = async () => {
  const c = narrator.chapter
  if (!c || !(await confirmar(`¿Eliminar «${c.title}»?`, 'Se borrarán el texto y su audio de este navegador. No se puede deshacer.', 'Eliminar capítulo'))) return
  exporting?.abort()
  narrator.unload()
  await db.del('chapters', c.id)
  await db.clearAudio(c.id)
  localStorage.removeItem('nv:pos:' + c.id)
  const i = chapters.findIndex((x) => x.id === c.id)
  chapters = chapters.filter((x) => x.id !== c.id)
  renderList()
  if (chapters.length) await openChapter(chapters[Math.min(i, chapters.length - 1)])
  void showSpace()
}

// ——— imágenes ———
/** Vuelve a codificar la imagen: descarta metadatos y cualquier contenido que no sean píxeles. */
async function safeImage(f: File, max: number, type: string): Promise<Blob> {
  const b = new Uint8Array(await f.slice(0, 16).arrayBuffer())
  const a = String.fromCharCode(...b)
  const ok = a.startsWith('\x89PNG') || a.startsWith('\xff\xd8\xff') || a.startsWith('GIF8') || (a.startsWith('RIFF') && a.slice(8, 12) === 'WEBP') || a.slice(4, 12) === 'ftypavif'
  if (!ok) throw new Error(`«${f.name}» no es una imagen PNG, JPG, WebP, AVIF o GIF`)
  if (f.size > 60e6) throw new Error(`«${f.name}» supera los 60 MB`)
  const bmp = await createImageBitmap(f).catch(() => { throw new Error(`«${f.name}» está dañada y no se puede abrir`) })
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * s)), Math.max(1, Math.round(bmp.height * s)))
  const g = c.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return c.convertToBlob({ type, quality: 0.93 })
}
async function addImages(list: File[]) {
  const novel = narrator.chapter!.novel
  const now = Date.now()
  for (const [i, f] of list.entries()) {
    try {
      const img: Img = { id: crypto.randomUUID(), novel, blob: await safeImage(f, 3840, 'image/webp'), order: now + i / 1000 }
      await db.put('images', img)
      bitmaps.set(img.id, await createImageBitmap(img.blob))
      images.push(img)
    } catch (e) { notify((e as Error).message) }
  }
  renderImages()
  refreshScene()
}
input('img-archivo').onchange = async () => { const l = [...input('img-archivo').files!]; input('img-archivo').value = ''; await addImages(l) }

let dragging: string | undefined
let thumbUrls: string[] = []
function renderImages() {
  thumbUrls.forEach((u) => URL.revokeObjectURL(u))
  thumbUrls = []
  $('imagenes').replaceChildren(...chapterImages().map((im, i) => {
    const src = URL.createObjectURL(im.blob)
    thumbUrls.push(src)
    const x = h('button', { type: 'button', textContent: '×', title: 'Quitar imagen' })
    x.setAttribute('aria-label', `Quitar imagen ${i + 1}`)
    x.onclick = async () => {
      images = images.filter((k) => k.id !== im.id)
      await db.del('images', im.id)
      renderImages()
      refreshScene()
      if (!exporting) { bitmaps.get(im.id)?.close(); bitmaps.delete(im.id) }
    }
    const el = h('div', { className: 'nv-thumb', draggable: true, title: 'Arrastra para cambiar el orden' }, h('img', { src, alt: `Imagen ${i + 1}` }), x)
    el.ondragstart = () => { dragging = im.id; el.classList.add('drag') }
    el.ondragend = () => el.classList.remove('drag')
    el.ondragover = (e) => e.preventDefault()
    el.ondrop = async (e) => {
      e.preventDefault()
      const list = chapterImages()
      const from = list.findIndex((k) => k.id === dragging)
      if (from < 0 || from === i) return
      const orders = list.map((k) => k.order)
      list.splice(i, 0, ...list.splice(from, 1))
      list.forEach((k, n) => (k.order = orders[n]))
      images.sort((a, b) => a.order - b.order)
      await db.put('images', ...list)
      renderImages()
      refreshScene()
    }
    return el
  }))
}

// ——— ajustes de aspecto ———
let lookTimer = 0
const changed = () => {
  refreshScene()
  syncPos()
  clearTimeout(lookTimer)
  lookTimer = window.setTimeout(() => save('look', look), 200)
}
function range(id: string, get: () => number, set: (v: number) => void) {
  const el = input(id), out = el.previousElementSibling!.querySelector('output')!
  const show = () => { el.value = String(Math.round(get() * 100)); out.textContent = `${el.value} %` }
  el.oninput = () => { set(+el.value / 100); out.textContent = `${el.value} %`; changed() }
  show()
  return show
}
range('sub-tam', () => look.sub.size, (v) => (look.sub.size = v))
range('sub-fondo', () => look.sub.bg, (v) => (look.sub.bg = v))
range('wm-op', () => look.wm.opacity, (v) => (look.wm.opacity = v))
range('wm-tam', () => look.wm.size, (v) => (look.wm.size = v))
const showX = range('wm-x', () => look.wm.x, (v) => (look.wm.x = v))
const showY = range('wm-y', () => look.wm.y, (v) => (look.wm.y = v))
const posButtons = ['Arriba', 'Centro', 'Abajo'].flatMap((v, y) => ['izquierda', 'centro', 'derecha'].map((hz, x) => {
  const b = h('button', { type: 'button', title: `${v}, ${hz}` })
  b.setAttribute('aria-label', `${v}, ${hz}`)
  b.dataset.p = `${x / 2},${y / 2}`
  b.onclick = () => { look.wm.x = x / 2; look.wm.y = y / 2; showX(); showY(); changed() }
  return b
}))
$('wm-pos').append(...posButtons)
const syncPos = () => posButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === `${look.wm.x},${look.wm.y}`)))
syncPos()
input('wm-texto').value = look.wm.text
input('wm-texto').oninput = () => { look.wm.text = cleanLine(input('wm-texto').value, 80); changed() }
input('wm-archivo').onchange = async () => {
  const f = input('wm-archivo').files?.[0]
  input('wm-archivo').value = ''
  if (!f) return
  try {
    const img: Img = { id: 'marca', novel: '', blob: await safeImage(f, 1600, 'image/png'), order: 0 }
    await db.put('images', img)
    bitmaps.set('marca', await createImageBitmap(img.blob))
    syncLogo()
    changed()
  } catch (e) { notify((e as Error).message) }
}
const syncLogo = () => {
  const on = bitmaps.has('marca')
  $('wm-quitar').hidden = !on
  $('wm-estado').textContent = on ? 'Cambiar logo' : 'Usar un logo'
  input('wm-texto').disabled = on
}
$('wm-quitar').onclick = async () => { await db.del('images', 'marca'); bitmaps.delete('marca'); syncLogo(); changed() }

const toggleSubs = () => { look.sub.show = input('sub-ver').checked = !look.sub.show; changed() }
player.vjs.on('nv-subtitles', toggleSubs)
input('sub-ver').checked = look.sub.show
input('sub-ver').onchange = toggleSubs
input('sub-palabra').checked = look.sub.karaoke
input('sub-palabra').onchange = () => { look.sub.karaoke = input('sub-palabra').checked; changed() }
input('sub-pos').value = look.sub.pos
input('sub-pos').onchange = () => { look.sub.pos = input('sub-pos').value as Look['sub']['pos']; changed() }
input('cada').value = String(look.every)
input('cada').onchange = () => { look.every = +input('cada').value; changed() }
input('encaje').value = look.fit
input('encaje').onchange = () => { look.fit = input('encaje').value as Look['fit']; changed() }
for (const [id, key] of [['calidad', 'quality'], ['fps', 'fps']] as const) {
  input(id).value = prefs[key]
  if (!input(id).value) input(id).value = prefs[key] = key === 'fps' ? '0' : '1080'
  input(id).onchange = () => { prefs[key] = input(id).value; savePrefs() }
}
const applyTheme = () => (document.documentElement.dataset.bsTheme = prefs.theme === 'light' ? 'light' : 'dark')
applyTheme()
$('tema').onclick = () => { prefs.theme = prefs.theme === 'light' ? 'dark' : 'light'; applyTheme(); savePrefs() }

// ——— descargas ———
let exporting: AbortController | undefined
const buttons = document.querySelectorAll<HTMLButtonElement>('[data-descarga]')
function progress(text: string, f: number, since: number, f0 = 0) {
  $('tarea-texto').textContent = text
  $('tarea-pct').textContent = `${Math.floor(f * 100)} %`
  $('tarea-barra').style.width = `${f * 100}%`
  const s = (performance.now() - since) / 1000
  const left = f - f0 > 0.01 && s > 3 ? (s / (f - f0)) * (1 - f) : NaN
  $('tarea-resto').textContent = Number.isNaN(left) ? '' : left > 90 ? `Quedan unos ${Math.round(left / 60)} min` : `Quedan unos ${Math.ceil(left)} s`
}
async function download(kind: 'mp3' | 'mp4') {
  const ch = narrator.chapter
  if (!ch || exporting) return
  if (!pool.size) return notify('La voz todavía se está cargando. Inténtalo en unos segundos.')
  const ctl = (exporting = new AbortController())
  buttons.forEach((b) => (b.disabled = true))
  $('tarea').hidden = false
  let worker: Worker | undefined
  // Evita que el equipo entre en suspensión a mitad de una exportación larga
  const lock = await (navigator as any).wakeLock?.request('screen').catch(() => undefined)
  try {
    let t0 = performance.now(), f0 = -1
    await narrator.generateAll((f) => { if (f0 < 0) f0 = f; progress('Generando la voz', f, t0, f0) }, ctl.signal)
    t0 = performance.now()
    const label = kind === 'mp3' ? 'Creando el MP3' : 'Creando el vídeo'
    progress(label, 0, t0)
    worker = new ExportWorker()
    const job: Job = {
      kind, chapter: ch.id, starts: narrator.starts, height: +prefs.quality, fps: +prefs.fps,
      segs: narrator.segs.map(({ key, text, pause }) => ({ key, text, pause })),
      scene: structuredClone(scene().data),
    }
    const file = await new Promise<Blob>((res, rej) => {
      ctl.signal.addEventListener('abort', () => rej(new DOMException('Cancelado', 'AbortError')))
      worker!.onerror = (e) => rej(new Error(e.message || 'No se pudo iniciar la exportación'))
      worker!.onmessage = ({ data }) => {
        if (data.error) rej(new Error(data.error))
        else if (data.file) res(data.file)
        else progress(label, data.progress, t0)
      }
      worker!.postMessage(job)
    })
    const type = kind === 'mp3' ? 'audio/mpeg' : 'video/mp4'
    const url = URL.createObjectURL(file.slice(0, file.size, type))
    const name = `${ch.novel} - ${ch.title}`.replace(/[\\/:*?"<>|.\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || 'capitulo'
    h('a', { href: url, download: `${name}.${kind}` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 600e3)
    notify(`${kind.toUpperCase()} listo: ${(file.size / 1e6).toFixed(1)} MB. Revisa tu carpeta de descargas.`)
  } catch (e) {
    if ((e as Error).name !== 'AbortError') notify((e as Error).message)
  } finally {
    worker?.terminate()
    lock?.release?.()
    exporting = undefined
    buttons.forEach((b) => (b.disabled = false))
    $('tarea').hidden = true
    void showSpace()
  }
}
buttons.forEach((b) => (b.onclick = () => download(b.dataset.descarga as 'mp3' | 'mp4')))
$('cancelar').onclick = () => exporting?.abort()
addEventListener('beforeunload', (e) => { if (exporting) e.preventDefault() })

// ——— espacio ———
async function showSpace() {
  const u = await navigator.storage?.estimate?.().catch(() => undefined)
  if (u?.usage) $('espacio').textContent = `${Math.round(u.usage / 1e6)} MB usados en este navegador`
}
$('liberar').onclick = async () => {
  if (exporting) return notify('Espera a que termine la descarga')
  if (!(await confirmar('¿Liberar el audio guardado?', 'Tus textos, imágenes y el minuto en que vas se conservan. La voz se volverá a generar cuando escuches cada capítulo.', 'Liberar audio'))) return
  narrator.pause()
  await db.clearAudio()
  if (narrator.chapter) await openChapter(narrator.chapter)
  void showSpace()
}

narrator.addEventListener('fail', (e) => notify((e as CustomEvent).detail))
let warned = false
narrator.addEventListener('full', () => { if (!warned) { warned = true; notify('El navegador se quedó sin espacio. Puedes seguir escuchando; libera audio guardado para poder descargar.') } })

// ——— arranque ———
async function voice() {
  const bar = $('voz-barra')
  try {
    await pool.start(
      (f) => { bar.hidden = false; (bar.firstElementChild as HTMLElement).style.width = `${f * 100}%`; $('voz-texto').textContent = f < 1 ? 'Cargando la voz' : 'Iniciando la voz…' },
      () => { $('voz-texto').textContent = 'Voz lista'; $('voz').classList.add('lista'); narrator.pump() },
    )
  } catch (e) {
    $('voz-texto').textContent = (e as Error).message
    $('voz').classList.add('error')
  }
  bar.hidden = true
  void showSpace()
}
async function start() {
  void voice()
  try { [chapters, images] = await Promise.all([db.all<Chapter>('chapters'), db.all<Img>('images')]) }
  catch { notify('Este navegador bloquea el almacenamiento. Sal del modo privado para guardar tus capítulos.') }
  await Promise.all(images.map(async (i) => { try { bitmaps.set(i.id, await createImageBitmap(i.blob)) } catch { /* imagen ilegible */ } }))
  await document.fonts.load('500 20px "Figtree Variable"').catch(() => {})
  syncLogo()
  renderList()
  refreshScene()
  const last = chapters.find((c) => c.id === prefs.last) ?? chapters[0]
  if (last) await openChapter(last)
}
void start()
