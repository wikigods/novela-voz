/** Video.js con una "Tech" propia: en vez de un archivo, reproduce la narración y el lienzo en vivo. */
import videojs from 'video.js/core'
import es from 'video.js/dist/lang/es.json'
import 'video.js/dist/video-js.css'
import type { Narrator } from './narrator'
import type { Scene } from './scene'
import { fmtTime } from './text'

videojs.addLanguage('es', es)
const Tech = videojs.getTech('Tech')
const Component = videojs.getComponent('Component')
const Button = videojs.getComponent('Button')
const make = videojs.dom.createEl

let N: Narrator
let scene: Scene

const frameAt = (t: number) => {
  const i = N.indexAt(t)
  const s = N.segs[i]
  return { text: s?.text ?? '', f: s ? Math.min(1, (t - N.starts[i]) / N.voiceDur(i)) : 0 }
}

const EVENTS: Record<string, string[]> = {
  play: ['play'], pause: ['pause'], playing: ['playing'], waiting: ['waiting'], timeupdate: ['timeupdate'], ended: ['ended'],
  seeking: ['seeking'], seeked: ['seeked'], ratechange: ['ratechange'], timeline: ['durationchange', 'progress'],
  loaded: ['loadstart', 'loadedmetadata', 'durationchange', 'loadeddata', 'canplay', 'timeupdate'],
}

class NarrationTech extends Tech {
  constructor(options: any, ready: any) {
    super(options, ready)
    for (const [from, to] of Object.entries(EVENTS)) N.addEventListener(from, () => to.forEach((x) => this.trigger(x)))
    N.audio.addEventListener('volumechange', () => this.trigger('volumechange'))
    this.triggerReady()
  }
  createEl() {
    const el = make('div', { className: 'vjs-tech nv-stage' })
    el.append(make('canvas', { className: 'nv-canvas' }))
    return el
  }
  play() { N.play(); return Promise.resolve() }
  pause() { N.pause() }
  paused() { return !N.playing }
  ended() { return N.ended }
  seeking() { return false }
  currentTime() { return N.time }
  setCurrentTime(t: number) { N.seek(t) }
  duration() { return N.duration }
  buffered() { return videojs.time.createTimeRanges(N.bufferedRanges()) }
  seekable() { return videojs.time.createTimeRanges([[0, N.duration]]) }
  volume() { return N.audio.volume }
  setVolume(v: number) { N.audio.volume = v }
  muted() { return N.audio.muted }
  setMuted(m: boolean) { N.audio.muted = m }
  playbackRate() { return N.audio.playbackRate }
  setPlaybackRate(r: number) { N.setRate(r) }
  defaultPlaybackRate() { return 1 }
  setDefaultPlaybackRate() {}
  readyState() { return N.segs.length ? 4 : 0 }
  networkState() { return 1 }
  src() { return 'narracion' }
  currentSrc() { return 'narracion' }
  load() {}
  reset() {}
  error() { return null }
  poster() { return '' }
  setPoster() {}
  controls() { return false }
  setControls() {}
  autoplay() { return false }
  setAutoplay() {}
  loop() { return false }
  setLoop() {}
  preload() { return 'auto' }
  setPreload() {}
  playsinline() { return true }
  setPlaysinline() {}
  played() { return videojs.time.createTimeRanges() }
  supportsFullScreen() { return false } // la pantalla completa la hace todo el reproductor, con sus controles
  static isSupported() { return true }
  static canPlayType() { return 'probably' }
  static canPlaySource() { return 'probably' }
}
Object.assign(NarrationTech.prototype, {
  featuresVolumeControl: true, featuresMuteControl: true, featuresPlaybackRate: true, featuresProgressEvents: true,
  featuresTimeupdateEvents: true, featuresFullscreenResize: false, featuresNativeTextTracks: false, featuresSourceset: false,
})
videojs.registerTech('Narracion', NarrationTech)

const ICON = {
  cc: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5l-3 3-3-3H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm6.6 8.6-1.2-.7c-.3.5-.7.7-1.2.7-.8 0-1.4-.6-1.4-1.6s.6-1.6 1.4-1.6c.5 0 .9.2 1.1.7l1.3-.7C10.100 8.500 9.300 8 8.200 8 6.400 8 5 9.200 5 11s1.300 3 3.200 3c1 0 1.900-.5 2.400-1.400Zm8 0-1.200-.7c-.3.5-.7.7-1.200.7-.8 0-1.400-.6-1.400-1.600s.6-1.600 1.400-1.600c.5 0 .9.2 1.100.7l1.300-.7c-.5-.9-1.300-1.400-2.400-1.400C14.400 8 13 9.200 13 11s1.300 3 3.200 3c1 0 1.900-.5 2.400-1.400Z',
  gear: 'M10.200 2h3.600l.5 2.700c.7.2 1.300.6 1.900 1l2.600-.9 1.800 3.100-2.100 1.800a7.600 7.600 0 0 1 0 2.300l2.100 1.800-1.800 3.100-2.600-.9c-.6.4-1.200.8-1.900 1l-.5 2.700h-3.600l-.5-2.700c-.7-.2-1.300-.6-1.900-1l-2.600.9-1.800-3.100 2.100-1.800a7.600 7.600 0 0 1 0-2.300L3.400 7.900l1.800-3.100 2.600.9c.6-.4 1.200-.8 1.900-1L10.200 2ZM12 14.200a3.300 3.300 0 1 0 0-6.600 3.300 3.300 0 0 0 0 6.600Z',
  pip: 'M4 5h6v2H5v12h12v-5h2v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm9-2h8v8h-2V6.400l-8.300 8.300-1.400-1.400L17.600 5H13V3Z',
}
function setIcon(el: HTMLElement, d: string) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS(ns, 'path')
  p.setAttribute('d', d)
  p.setAttribute('fill-rule', 'evenodd')
  svg.append(p)
  el.querySelector('.vjs-icon-placeholder')?.replaceChildren(svg)
}

class CaptionsButton extends Button {
  constructor(p: any, o: any) {
    super(p, o)
    this.controlText('Subtítulos')
    setIcon(this.el(), ICON.cc)
  }
  buildCSSClass() { return 'nv-cc ' + super.buildCSSClass() }
  handleClick() { this.player().trigger('nv-subtitles') }
}
videojs.registerComponent('NvCaptions', CaptionsButton)

class PipButton extends Button {
  constructor(p: any, o: any) {
    super(p, o)
    this.controlText('Ventana flotante')
    setIcon(this.el(), ICON.pip)
    if (!document.pictureInPictureEnabled || !HTMLCanvasElement.prototype.captureStream) this.hide()
  }
  buildCSSClass() { return 'nv-pip ' + super.buildCSSClass() }
  async handleClick() {
    if (document.pictureInPictureElement) return document.exitPictureInPicture()
    const v = (this.video_ ??= Object.assign(document.createElement('video'), { muted: true, playsInline: true }))
    v.srcObject = this.player().el().querySelector('.nv-canvas').captureStream(12)
    this.player().trigger('nv-redraw')
    try { await v.play(); await v.requestPictureInPicture() } catch (e) { console.warn(e) }
  }
}
videojs.registerComponent('NvPip', PipButton)

class SettingsButton extends Component {
  createEl() {
    const el = make('div', { className: 'nv-settings vjs-control' })
    const b = make('button', { className: 'vjs-button', type: 'button', title: 'Velocidad' }, { 'aria-label': 'Velocidad', 'aria-expanded': 'false' })
    b.append(make('span', { className: 'vjs-icon-placeholder' }))
    setIcon(b, ICON.gear)
    const menu = make('div', { className: 'nv-menu', hidden: true }, { role: 'menu' })
    menu.append(make('div', { className: 'nv-menu-title', textContent: 'Velocidad' }))
    const toggle = (on: boolean) => {
      menu.hidden = !on
      b.setAttribute('aria-expanded', String(on))
      menu.querySelectorAll('[data-r]').forEach((x: HTMLElement) => x.setAttribute('aria-checked', String(+x.dataset.r! === N.audio.playbackRate)))
    }
    for (const r of [0.75, 1, 1.15, 1.25, 1.5, 1.75, 2]) {
      const it = make('button', { type: 'button', textContent: r === 1 ? 'Normal' : `${r}×` }, { role: 'menuitemradio', 'data-r': String(r) })
      it.addEventListener('click', () => { this.player().playbackRate(r); toggle(false) })
      menu.append(it)
    }
    b.addEventListener('click', () => toggle(menu.hidden))
    document.addEventListener('pointerdown', (e) => el.contains(e.target as Node) || toggle(false))
    el.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Escape') { toggle(false); b.focus() } })
    el.append(b, menu)
    return el
  }
}
videojs.registerComponent('NvSettings', SettingsButton)

export interface PlayerApi { vjs: any; setScene(s: Scene): void }

export function createPlayer(el: HTMLElement, narrator: Narrator, first: Scene): PlayerApi {
  N = narrator
  scene = first
  const p = videojs(el, {
    controls: true, fluid: true, aspectRatio: '16:9', language: 'es', techOrder: ['Narracion'], preload: 'auto', inactivityTimeout: 2600,
    userActions: { click: false, doubleClick: false, hotkeys: false },
    textTrackSettings: false, errorDisplay: false,
    controlBar: {
      volumePanel: { inline: true },
      children: ['playToggle', 'progressControl', 'remainingTimeDisplay', 'volumePanel', 'NvCaptions', 'NvSettings', 'NvPip', 'fullscreenToggle'],
    },
  })
  p.src({ src: 'narracion', type: 'application/x-narracion' })
  const root: HTMLElement = p.el()
  const canvas = root.querySelector<HTMLCanvasElement>('.nv-canvas')!
  const stage = root.querySelector<HTMLElement>('.nv-stage')!
  const ctx = canvas.getContext('2d', { alpha: false })!

  // ——— lienzo ———
  const redraw = (force = false) => {
    const t = N.time
    const { text, f } = frameAt(t)
    scene.lift = stage.clientWidth < 600 && (p.userActive() || !N.playing) ? 0.11 : 0
    const idle = !N.playing && t < 0.05 // antes de empezar se muestra la imagen limpia
    scene.draw(ctx, canvas.width, canvas.height, t, N.duration, idle ? '' : text, f, force)
  }
  const resize = () => {
    const w = Math.min(1920, Math.max(640, Math.round((stage.clientWidth * Math.min(2, devicePixelRatio)) / 16) * 16))
    if (canvas.width !== w) { canvas.width = w; canvas.height = (w * 9) / 16; redraw(true) }
  }
  new ResizeObserver(resize).observe(stage)
  let raf = 0
  const loop = () => { redraw(); raf = requestAnimationFrame(loop) }
  N.addEventListener('play', () => { cancelAnimationFrame(raf); loop() })
  N.addEventListener('pause', () => { cancelAnimationFrame(raf); redraw() })
  N.addEventListener('timeupdate', () => redraw()) // también en segundo plano, para la ventana flotante
  N.addEventListener('loaded', () => { p.removeClass('vjs-ended'); redraw(true) })
  p.on('nv-redraw', () => redraw(true))
  p.on(['useractive', 'userinactive'], () => redraw())

  // ——— marcas de escena y vista previa al pasar el cursor ———
  const holder = root.querySelector<HTMLElement>('.vjs-progress-holder')!
  const marksEl = make('div', { className: 'nv-marks' })
  holder.append(marksEl)
  const marks = () => {
    const d = N.duration
    const at = N.segs.filter((s) => s.scene && s.i > 0).map((s) => N.starts[s.i])
    const n = scene.data.images.length, every = scene.data.look.every || d / n
    if (n > 1) for (let t = every; t < d - 1 && at.length < 60; t += every) at.push(t)
    marksEl.replaceChildren(...at.slice(0, 60).map((t) => {
      const m = document.createElement('i')
      m.style.left = `${(t / d) * 100}%`
      return m
    }))
  }
  let markTimer = 0
  N.addEventListener('timeline', () => { clearTimeout(markTimer); markTimer = window.setTimeout(marks, 300) })

  const tip = make('div', { className: 'nv-preview', hidden: true })
  const tc: HTMLCanvasElement = make('canvas', { width: 400, height: 225 })
  const tl = make('span')
  tip.append(tc, tl)
  root.append(tip)
  const tctx = tc.getContext('2d', { alpha: false })!
  const showTip = (t: number) => {
    tip.hidden = false
    const hr = holder.getBoundingClientRect()
    const x = hr.left + (t / N.duration) * hr.width - root.getBoundingClientRect().left
    const w = tip.offsetWidth
    const left = Math.max(8, Math.min(root.clientWidth - w - 8, x - w / 2))
    tip.style.left = `${left}px`
    tip.style.setProperty('--nub', `${Math.max(14, Math.min(w - 14, x - left))}px`)
    scene.draw(tctx, 400, 225, t, N.duration, '', 0, true)
    tl.textContent = fmtTime(t)
  }
  const bar = root.querySelector<HTMLElement>('.vjs-progress-control')!
  bar.addEventListener('pointermove', (e) => {
    const r = holder.getBoundingClientRect()
    if (N.duration) showTip(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * N.duration)
  })
  bar.addEventListener('pointerleave', () => (tip.hidden = true))
  bar.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') tip.hidden = true })

  // ——— gestos en toda la pantalla ———
  const flash = make('div', { className: 'nv-flash' })
  root.append(flash)
  let flashTimer = 0
  const say = (s: string, side: string) => {
    flash.textContent = s
    flash.dataset.side = side
    flash.classList.add('on')
    clearTimeout(flashTimer)
    flashTimer = window.setTimeout(() => flash.classList.remove('on'), 650)
  }
  const jump = (d: number) => { N.seek(N.time + d); say(`${d > 0 ? '+' : '−'}${Math.abs(d)} s`, d > 0 ? 'right' : 'left') }
  const toggle = () => (N.playing ? N.pause() : N.play())
  const fullscreen = () => (p.isFullscreen() ? p.exitFullscreen() : p.requestFullscreen())

  let down: { x: number; y: number; t: number; drag: boolean } | undefined
  let lastTap = 0, lastSide = ''
  stage.addEventListener('pointerdown', (e) => {
    if (e.button || !N.duration) return
    down = { x: e.clientX, y: e.clientY, t: N.time, drag: false }
    try { stage.setPointerCapture(e.pointerId) } catch { /* puntero ya liberado */ }
  })
  const target = (e: PointerEvent) => {
    const span = Math.min(N.duration, Math.max(90, N.duration * 0.2)) // lo que abarca el ancho de la pantalla
    return Math.max(0, Math.min(N.duration, down!.t + ((e.clientX - down!.x) / stage.clientWidth) * span))
  }
  stage.addEventListener('pointermove', (e) => {
    p.reportUserActivity(e)
    if (!down) return
    const dx = Math.abs(e.clientX - down.x)
    if (!down.drag && dx > 14 && dx > Math.abs(e.clientY - down.y) * 1.5) down.drag = true
    if (down.drag) showTip(target(e))
  })
  stage.addEventListener('pointerup', (e) => {
    const d = down
    if (!d) return
    const to = target(e)
    down = undefined
    if (d.drag) { N.seek(to); tip.hidden = true; return }
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 14) return
    const r = stage.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width
    const side = fx < 0.33 ? 'left' : fx > 0.67 ? 'right' : 'mid'
    const now = performance.now()
    const dbl = now - lastTap < 320 && side === lastSide
    lastTap = now
    lastSide = side
    toggle() // el primer toque actúa al instante; el segundo lo deshace y salta
    if (!dbl) return
    if (side === 'left') jump(-10)
    else if (side === 'right') jump(10)
    else fullscreen()
  })
  stage.addEventListener('pointercancel', () => { down = undefined; tip.hidden = true })

  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal.show')) return
    if (t.closest('input,textarea,select,.offcanvas,[role=slider],[role=menu],[role=tablist]')) return
    if (e.key === ' ' && t.closest('button,a,[role=button],label,summary')) return
    const act: Record<string, () => void> = {
      ' ': toggle, k: toggle, arrowleft: () => jump(-10), arrowright: () => jump(10), j: () => jump(-30), l: () => jump(30),
      f: fullscreen, m: () => p.muted(!p.muted()), c: () => p.trigger('nv-subtitles'),
    }
    const go = act[e.key.toLowerCase()]
    if (!go) return
    e.preventDefault()
    go()
    p.reportUserActivity(e)
  })

  if ('mediaSession' in navigator) {
    const on = (a: MediaSessionAction, f: () => void) => { try { navigator.mediaSession.setActionHandler(a, f) } catch { /* no disponible */ } }
    on('play', () => N.play())
    on('pause', () => N.pause())
    on('seekbackward', () => N.seek(N.time - 10))
    on('seekforward', () => N.seek(N.time + 10))
  }
  resize()
  return { vjs: p, setScene(s) { scene = s; redraw(true); marks() } }
}
