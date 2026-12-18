import TtsWorker from './tts.worker?worker'

const MODEL = new URL('./voice/es_MX-claude-high.onnx', document.baseURI).href
const CACHE = 'voz-es_MX-claude-high-v1'

/** Descarga la voz incluida en el sitio una sola vez y la deja guardada en el navegador. */
async function loadModel(onProgress: (f: number) => void): Promise<Blob> {
  const cache = await caches.open(CACHE).catch(() => undefined) // sin caché (modo privado) también funciona
  const hit = await cache?.match(MODEL)
  if (hit) return hit.blob()
  const res = await fetch(MODEL)
  if (!res.ok || !res.body) throw new Error(`No se pudo cargar la voz (${res.status})`)
  const total = 63122309
  let got = 0
  const parts: Uint8Array<ArrayBuffer>[] = []
  for (const r = res.body.getReader(); ; ) {
    const { done, value } = await r.read()
    if (done) break
    parts.push(value as Uint8Array<ArrayBuffer>)
    onProgress(Math.min(1, (got += value.length) / total))
  }
  if (got !== total) throw new Error('La voz se descargó incompleta. Recarga la página para reintentarlo.')
  const blob = new Blob(parts as BlobPart[])
  await cache?.put(MODEL, new Response(blob)).catch(() => {})
  return blob
}

interface Slot { w: Worker; busy: boolean }

/** Varios workers generando frases distintas a la vez. */
export class VoicePool {
  private slots: Slot[] = []
  private seq = 0
  size = 0

  async start(onProgress: (f: number) => void, onReady: () => void) {
    const [model, config] = await Promise.all([
      loadModel(onProgress),
      fetch(MODEL + '.json').then((r) => r.json()),
    ])
    const mem = (navigator as any).deviceMemory ?? 8
    const n = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2), Math.floor(mem / 2)))
    const add = async () => {
      const w = new TtsWorker()
      await this.call(w, { type: 'init', model, config })
      this.slots.push({ w, busy: false })
      this.size = this.slots.length
      onReady()
    }
    await add() // el primero ya permite escuchar; los demás se suman después
    void (async () => { for (let i = 1; i < n; i++) await add().catch(console.warn) })()
  }

  private call(w: Worker, msg: object): Promise<any> {
    const id = ++this.seq
    return new Promise((res, rej) => {
      const end = () => { w.removeEventListener('message', on); w.removeEventListener('error', err) }
      const on = (e: MessageEvent) => {
        if (e.data.id !== id) return
        end()
        e.data.error ? rej(new Error(e.data.error)) : res(e.data)
      }
      const err = (e: ErrorEvent) => { end(); rej(new Error(e.message || 'El motor de voz se detuvo')) }
      w.addEventListener('message', on)
      w.addEventListener('error', err)
      w.postMessage({ id, ...msg })
    })
  }

  get idle() { return this.slots.some((s) => !s.busy) }

  async speak(text: string): Promise<Int16Array<ArrayBuffer>> {
    const s = this.slots.find((x) => !x.busy)!
    s.busy = true
    try { return (await this.call(s.w, { type: 'speak', text })).pcm }
    finally { s.busy = false }
  }
}
