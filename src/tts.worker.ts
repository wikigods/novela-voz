/** Voz Piper es_MX-claude-high dentro del navegador: texto -> fonemas (espeak-ng) -> audio (ONNX). */
import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import Espeak from './vendor/espeak/espeak-ng.js'
import dataUrl from './vendor/espeak/espeak-ng.data?url'

let session: ort.InferenceSession
let ids: Record<string, number[]>
let infer: { noise_scale: number; length_scale: number; noise_w: number }
let phon: (t: string) => string

async function init(model: Blob, config: any) {
  ids = config.phoneme_id_map
  infer = config.inference
  const data = await (await fetch(dataUrl)).arrayBuffer()
  const m = await Espeak({ getPreloadedPackage: () => data })
  const w = new m.eSpeakNGWorker()
  if (w.set_voice('es-419', 'es-419', 0, 0, 0) !== 0) throw new Error('No se pudo cargar el idioma español')
  const dec = new TextDecoder()
  phon = (t) => {
    const r = w.convert_to_phonemes(t, true)
    const s = typeof r === 'string' ? r : dec.decode(m.HEAPU8.slice(r.ptr, m.HEAPU8.indexOf(0, r.ptr)))
    // "_" separa fonemas y "|" palabras; un hueco vacío es la semivocal ʲ que Piper sí usa
    return s.replace(/__/g, 'ʲ').replace(/_(?=\s|$)/g, 'ʲ').replace(/[_|]/g, '').replace(/\([a-z-]+\)/g, '').replace(/\s+/g, ' ').trim()
  }
  ort.env.wasm.numThreads = 1 // el paralelismo se consigue con varios workers
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href }
  session = await ort.InferenceSession.create(await model.arrayBuffer(), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
}

const ABBR: Record<string, string> = {
  sr: 'señor', sra: 'señora', srta: 'señorita', sres: 'señores', dr: 'doctor', dra: 'doctora', ud: 'usted', uds: 'ustedes',
  vd: 'usted', prof: 'profesor', lic: 'licenciado', ing: 'ingeniero', av: 'avenida', núm: 'número', pág: 'página', cap: 'capítulo', etc: 'etcétera', dña: 'doña',
}
function spoken(t: string): string {
  return t
    .replace(/(?<!\p{L})(sres|sra|srta|sr|dra|dr|uds|ud|vd|prof|lic|ing|av|núm|pág|cap|dña)\.(?=\s)/giu, (_, a) => ABBR[a.toLowerCase()])
    .replace(/(?<!\p{L})etc\./giu, 'etcétera.')
    .replace(/(?<!\p{L})\p{Lu}{4,}(?!\p{L})/gu, (w) => (/^[IVXLCDM]+$/.test(w) ? w : w.toLowerCase())) // evita el deletreo de MAYÚSCULAS
    .replace(/…/g, '...')
    .replace(/https?:\/\/\S+/g, 'enlace')
    .replace(/[«»"“”„‘’`*_#~^|<>{}\[\]\\¿¡]/g, '')
    .replace(/^\s*[—–-]+\s*/, '')
    .replace(/([.,;:!?])\s*[—–]+\s*/g, '$1 ')
    .replace(/\s*[—–]+([.,;:!?])/g, '$1')
    .replace(/\s*[—–()]+\s*/g, ', ')
    .replace(/\s-\s*/g, ', ')
}

function toIds(text: string): number[] {
  let out = ''
  for (const m of spoken(text).matchAll(/(.+?)([.,;:!?]+(?=\s|$)|$)/gsu)) {
    const body = /[\p{L}\p{N}]/u.test(m[1]) ? phon(m[1].trim()) : ''
    if (!body) continue
    const p = m[2].includes('?') ? '?' : m[2].includes('!') ? '!' : (m[2][0] ?? '.')
    out += (out ? ' ' : '') + body + p
  }
  if (!out) return []
  const seq = [1]
  for (const ch of out.normalize('NFD')) if (ids[ch]) seq.push(0, ...ids[ch])
  seq.push(0, 2)
  return seq
}

async function speak(text: string): Promise<Int16Array<ArrayBuffer>> {
  const seq = toIds(text)
  if (!seq.length) return new Int16Array(4410)
  const out = await session.run({
    input: new ort.Tensor('int64', BigInt64Array.from(seq, BigInt), [1, seq.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(seq.length)), [1]),
    scales: new ort.Tensor('float32', [infer.noise_scale, infer.length_scale, infer.noise_w], [3]),
  })
  const f = out[session.outputNames[0]].data as Float32Array
  const pcm = new Int16Array(f.length)
  const fade = 110 // 5 ms: evita chasquidos entre frases
  for (let i = 0; i < f.length; i++) {
    const g = Math.min(1, i / fade, (f.length - 1 - i) / fade)
    pcm[i] = Math.max(-1, Math.min(1, f[i] * 0.95)) * 32767 * g
  }
  return pcm
}

self.onmessage = async (e: MessageEvent) => {
  const { id, type } = e.data
  try {
    if (type === 'init') {
      await init(e.data.model, e.data.config)
      self.postMessage({ id })
    } else {
      const pcm = await speak(e.data.text)
      self.postMessage({ id, pcm }, { transfer: [pcm.buffer] })
    }
  } catch (err) {
    self.postMessage({ id, error: String((err as Error)?.message ?? err) })
  }
}
