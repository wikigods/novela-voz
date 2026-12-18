/** Narra un capítulo como si fuera un medio normal, generando la voz por delante mientras se escucha. */
import { RATE, durations, getAudio, putAudio, type Chapter } from './db'
import { segment, type Segment } from './text'
import type { VoicePool } from './tts'

export function wav(pcm: Int16Array<ArrayBuffer>, pause: number): Blob {
  const tail = Math.round(pause * RATE)
  const n = (pcm.length + tail) * 2
  const h = new DataView(new ArrayBuffer(44))
  const str = (o: number, s: string) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); h.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); h.setUint32(16, 16, true)
  h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, RATE, true); h.setUint32(28, RATE * 2, true)
  h.setUint16(32, 2, true); h.setUint16(34, 16, true); str(36, 'data'); h.setUint32(40, n, true)
  return new Blob([h.buffer, pcm, new Int16Array(tail)], { type: 'audio/wav' })
}

export class Narrator extends EventTarget {
  chapter?: Chapter
  segs: Segment[] = []
  known: (number | undefined)[] = [] // segundos de voz reales; undefined = aún estimado
  starts = new Float64Array(1)
  idx = 0
  playing = false
  waiting = false
  ended = false
  readonly audio = new Audio()
  private offset = 0
  private frac = 0 // posición relativa pedida dentro de una frase aún sin generar
  private loaded = -1
  private urls = new Map<number, string>()
  private memory = new Map<string, Int16Array<ArrayBuffer>>() // solo si el disco está lleno
  private inflight = new Set<string>()
  private tries = new Map<string, number>()
  private fullMode = false
  private gen = 0
  private unlocked = false

  constructor(private pool: VoicePool) {
    super()
    const a = this.audio
    a.preload = 'auto'
    a.addEventListener('ended', () => this.loaded === this.idx && this.next())
    a.addEventListener('error', () => this.loaded === this.idx && this.fail('El navegador no pudo reproducir el audio'))
    // Una pausa que venga de fuera (auriculares, sistema) también debe reflejarse
    a.addEventListener('pause', () => {
      if (this.playing && !this.waiting && this.loaded === this.idx && a.paused && !a.ended) this.pause()
    })
    setInterval(() => this.playing && !this.waiting && this.emit('timeupdate'), 250)
  }

  private emit(type: string, detail?: unknown) { this.dispatchEvent(new CustomEvent(type, { detail })) }
  private fail(msg: string) { this.pause(); this.emit('fail', msg) }

  async load(ch: Chapter, at?: { c: number; off: number }) {
    const gen = ++this.gen
    this.pause()
    this.loaded = -1
    this.audio.removeAttribute('src')
    this.urls.forEach((u) => URL.revokeObjectURL(u))
    this.urls.clear(); this.memory.clear(); this.tries.clear()
    const segs = segment(ch.text)
    const dur = await durations(ch.id)
    if (gen !== this.gen) return
    this.chapter = ch
    this.segs = segs
    this.known = segs.map((s) => (dur.has(s.key) ? dur.get(s.key)! / RATE : undefined))
    this.fullMode = this.ended = false
    const i = at ? segs.findIndex((s) => s.end > at.c) : 0
    this.idx = Math.max(0, i)
    this.offset = i >= 0 && at ? at.off : 0
    this.frac = 0
    this.recalc()
    this.emit('loaded')
    this.pump()
  }
  unload() {
    this.gen++
    this.pause()
    this.chapter = undefined
    this.segs = []; this.known = []; this.idx = 0; this.offset = this.frac = 0; this.loaded = -1; this.ended = false
    this.audio.removeAttribute('src')
    this.recalc()
    this.emit('loaded')
  }

  // ——— línea de tiempo ———
  private recalc() {
    let sec = 40, chars = 620 // ritmo medio de esta voz; se afina con lo ya generado
    this.segs.forEach((s, i) => { if (this.known[i] !== undefined) { sec += this.known[i]!; chars += s.text.length } })
    const rate = sec / chars
    const st = new Float64Array(this.segs.length + 1)
    this.segs.forEach((s, i) => (st[i + 1] = st[i] + (this.known[i] ?? s.text.length * rate) + s.pause))
    this.starts = st
    this.emit('timeline')
  }
  voiceDur(i: number) { return this.segs[i] ? this.starts[i + 1] - this.starts[i] - this.segs[i].pause : 1 }
  get duration() { return this.starts[this.segs.length] || 0 }
  get time() {
    if (!this.segs.length) return 0
    if (this.ended) return this.duration
    const off = this.loaded === this.idx && this.audio.readyState
      ? this.audio.currentTime
      : this.offset || this.frac * this.voiceDur(this.idx)
    return Math.min(this.starts[this.idx] + off, this.starts[this.idx + 1])
  }
  indexAt(t: number) {
    let a = 0, b = this.segs.length - 1
    while (a < b) {
      const m = (a + b + 1) >> 1
      if (this.starts[m] <= t) a = m
      else b = m - 1
    }
    return Math.max(0, a)
  }
  get readyCount() { return this.known.reduce<number>((n, k) => n + (k !== undefined ? 1 : 0), 0) }
  bufferedRanges(): [number, number][] {
    const r: [number, number][] = []
    this.known.forEach((k, i) => {
      if (k === undefined) return
      const last = r[r.length - 1]
      if (last && last[1] === this.starts[i]) last[1] = this.starts[i + 1]
      else r.push([this.starts[i], this.starts[i + 1]])
    })
    return r
  }
  /** Posición estable para guardar: ligada al texto, no a duraciones estimadas. */
  position() {
    const s = this.segs[this.idx]
    return s && {
      c: this.ended ? 0 : s.start,
      off: this.ended ? 0 : Math.max(0, this.time - this.starts[this.idx]),
      t: this.time,
      d: this.duration,
    }
  }

  // ——— reproducción ———
  play() {
    if (!this.segs.length || this.playing) return
    if (this.ended) { this.idx = 0; this.offset = this.frac = 0; this.ended = false; this.loaded = -1 }
    this.playing = true
    if (!this.unlocked) { // dentro del clic, para que el navegador permita el audio posterior
      this.unlocked = true
      if (this.loaded !== this.idx) {
        this.audio.src = URL.createObjectURL(wav(new Int16Array(220), 0))
        this.audio.play().catch(() => {})
      }
    }
    this.emit('play')
    void this.begin()
  }
  pause() {
    if (!this.playing) return
    if (this.loaded === this.idx) this.offset = this.time - this.starts[this.idx]
    this.playing = this.waiting = false
    this.audio.pause()
    this.emit('pause')
  }
  seek(t: number) {
    if (!this.segs.length) return
    t = Math.max(0, Math.min(t, this.duration - 0.05))
    const i = this.indexAt(t)
    this.seekSegment(i, t - this.starts[i])
  }
  seekSegment(i: number, off = 0) {
    this.emit('seeking')
    this.ended = false
    const same = i === this.loaded
    this.idx = i
    if (this.known[i] === undefined) { this.offset = 0; this.frac = Math.min(1, off / this.voiceDur(i)) }
    else { this.offset = off; this.frac = 0 }
    if (same) this.audio.currentTime = off
    else { this.loaded = -1; this.audio.pause() }
    this.emit('seeked')
    this.emit('timeupdate')
    if (this.playing && !(same && !this.audio.paused)) void this.begin()
    this.pump()
  }

  private async begin() {
    const i = this.idx, gen = this.gen
    const stale = () => gen !== this.gen || i !== this.idx || !this.playing
    if (this.loaded !== i) {
      const slow = setTimeout(() => { if (!stale()) { this.waiting = true; this.emit('waiting') } }, 120)
      let url: string
      try { url = await this.url(i) }
      catch (e) { if (!stale()) this.fail((e as Error).message); return }
      finally { clearTimeout(slow) }
      if (stale()) return
      if (this.frac) { this.offset = this.frac * this.voiceDur(i); this.frac = 0 }
      const { playbackRate } = this.audio
      this.audio.src = url
      this.audio.defaultPlaybackRate = this.audio.playbackRate = playbackRate
      if (this.offset > 0.02) this.audio.currentTime = this.offset
      this.loaded = i
    }
    this.waiting = false
    try { await this.audio.play() }
    catch (e) { if ((e as Error).name === 'NotAllowedError' && !stale()) this.pause(); return }
    if (stale()) return
    this.emit('playing')
    this.pump()
    if (i + 1 < this.segs.length && this.known[i + 1] !== undefined) void this.url(i + 1).catch(() => {})
  }
  private next() {
    if (!this.playing) return
    this.offset = this.frac = 0
    if (this.idx + 1 >= this.segs.length) {
      this.playing = false
      this.ended = true
      this.emit('timeupdate'); this.emit('pause'); this.emit('ended')
      return
    }
    this.idx++
    void this.begin()
  }
  setRate(r: number) { this.audio.defaultPlaybackRate = this.audio.playbackRate = r; this.emit('ratechange') }

  private async url(i: number): Promise<string> {
    const hit = this.urls.get(i)
    if (hit) return hit
    const s = this.segs[i], ch = this.chapter!, gen = this.gen
    const read = async () => this.memory.get(s.key) ?? (await getAudio(ch.id, s.key))
    if (this.known[i] === undefined) await this.need(i)
    let pcm = await read()
    if (!pcm && gen === this.gen) { // el navegador borró el audio: se vuelve a generar
      this.known[i] = undefined
      await this.need(i)
      pcm = await read()
    }
    if (!pcm || gen !== this.gen) throw new Error('Audio no disponible')
    const again = this.urls.get(i)
    if (again) return again
    const u = URL.createObjectURL(wav(pcm, s.pause))
    this.urls.set(i, u)
    for (const [k, v] of this.urls) {
      if (k !== i && (k < this.idx - 2 || k > this.idx + 3)) { URL.revokeObjectURL(v); this.urls.delete(k) }
    }
    return u
  }

  // ——— generación ———
  private exhausted(i: number) { return (this.tries.get(this.segs[i].key) ?? 0) >= 3 }

  /** Espera a que `test` devuelva true; se reevalúa con cada cambio de la línea de tiempo. */
  private until(test: () => boolean, signal?: AbortSignal): Promise<void> {
    const gen = this.gen
    return new Promise((res, rej) => {
      const end = (e?: Error) => {
        this.removeEventListener('timeline', check)
        this.removeEventListener('loaded', check)
        signal?.removeEventListener('abort', check)
        if (e) rej(e)
        else res()
      }
      const check = () => {
        if (signal?.aborted) return end(new DOMException('Cancelado', 'AbortError'))
        if (gen !== this.gen) return end(new Error('Se cambió de capítulo mientras se generaba la voz'))
        try { if (test()) end() } catch (e) { end(e as Error) }
      }
      this.addEventListener('timeline', check)
      this.addEventListener('loaded', check)
      signal?.addEventListener('abort', check)
      this.pump()
      check()
    })
  }
  private need(i: number) {
    return this.until(() => {
      if (this.known[i] === undefined && this.exhausted(i)) throw new Error('No se pudo generar la voz de esta frase')
      return this.known[i] !== undefined
    })
  }
  private pick(): number {
    const free = (i: number) => this.known[i] === undefined && !this.inflight.has(this.segs[i].key) && !this.exhausted(i)
    const limit = this.starts[this.idx] + (this.playing ? 240 : 40)
    for (let i = this.idx; i < this.segs.length; i++) {
      if (!this.fullMode && this.starts[i] > limit) return -1
      if (free(i)) return i
    }
    if (this.fullMode) for (let i = 0; i < this.idx; i++) if (free(i)) return i
    return -1
  }
  /** Reparte trabajo a los workers libres, empezando por lo que se va a escuchar antes. */
  pump() {
    while (this.chapter && this.pool.idle) {
      const i = this.pick()
      if (i < 0) return
      const s = this.segs[i], ch = this.chapter, gen = this.gen
      this.inflight.add(s.key)
      this.pool.speak(s.text).then(async (pcm) => {
        await putAudio(ch.id, s.key, pcm).catch(() => {
          if (gen !== this.gen) return
          this.memory.set(s.key, pcm)
          this.emit('full')
        })
        if (gen === this.gen) this.segs.forEach((x, k) => { if (x.key === s.key) this.known[k] = pcm.length / RATE })
      }).catch((e) => {
        console.warn('voz:', e)
        if (gen === this.gen) this.tries.set(s.key, (this.tries.get(s.key) ?? 0) + 1)
      }).finally(() => {
        this.inflight.delete(s.key)
        if (gen === this.gen) this.recalc()
        this.pump()
      })
    }
  }
  /** Genera el capítulo completo (necesario para descargar). */
  async generateAll(onProgress: (f: number) => void, signal: AbortSignal) {
    const gen = this.gen
    this.fullMode = true
    try {
      await this.until(() => {
        const n = this.readyCount
        onProgress(n / this.segs.length)
        if (n < this.segs.length && this.segs.some((s) => this.known[s.i] === undefined && this.exhausted(s.i)))
          throw new Error('No se pudo generar la voz de una frase')
        return n === this.segs.length
      }, signal)
      if (this.memory.size) throw new Error('No queda espacio en el navegador para preparar la descarga. Libera audio guardado e inténtalo de nuevo.')
    } finally { if (gen === this.gen) this.fullMode = false }
  }
}
