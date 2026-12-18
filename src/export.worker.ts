/** Crea el MP3 o el MP4 en segundo plano, en el equipo del usuario, escribiendo a disco sin llenar la memoria. */
import {
  AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp3OutputFormat, Mp4OutputFormat, Output, StreamTarget,
  canEncodeAudio, canEncodeVideo, type StreamTargetChunk,
} from 'mediabunny'
import { registerMp3Encoder } from '@mediabunny/mp3-encoder'
import { registerAacEncoder } from '@mediabunny/aac-encoder'
import fontUrl from '@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2?url'
import { RATE, getAudio } from './db'
import { Scene, type SceneData } from './scene'

export interface Job {
  kind: 'mp3' | 'mp4'
  chapter: string
  segs: { key: string; text: string; pause: number }[]
  starts: Float64Array
  height: number
  fps: number // 0 = automático: un cuadro solo cuando cambia la imagen
  scene: SceneData
}

/** Duplica la frecuencia (22 050 -> 44 100 Hz, la que admite AAC) con un filtro que no añade ruido metálico. */
const TAPS = Array.from({ length: 16 }, (_, k) => {
  const x = k + 0.5
  return (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / 16))
})
function upsample2(a: Int16Array): Int16Array<ArrayBuffer> {
  const o = new Int16Array(a.length * 2)
  for (let i = 0; i < a.length; i++) {
    o[i * 2] = a[i]
    let s = 0
    for (let k = 0; k < 16; k++) s += TAPS[k] * ((a[i - k] ?? 0) + (a[i + 1 + k] ?? 0))
    o[i * 2 + 1] = Math.max(-32768, Math.min(32767, s))
  }
  return o
}

async function openTarget(ext: string) {
  try {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('descargas', { create: true })
    // Limpia restos de exportaciones de hace más de una hora
    for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemFileHandle]>) {
      const f = await h.getFile().catch(() => null)
      if (f && Date.now() - f.lastModified > 3600e3) await dir.removeEntry(name).catch(() => {})
    }
    const handle = await dir.getFileHandle(`${crypto.randomUUID()}.${ext}`, { create: true })
    const file = await handle.createWritable()
    const target = new StreamTarget(new WritableStream<StreamTargetChunk>({
      write: (c) => file.write(c),
      close: () => file.close(),
      abort: (r) => file.abort(r),
    }), { chunked: true, chunkSize: 4 * 2 ** 20 })
    return { target, result: () => handle.getFile() as Promise<Blob> }
  } catch { // navegador sin almacenamiento de archivos: en memoria
    const target = new BufferTarget()
    return { target, result: async () => new Blob([target.buffer!]) }
  }
}

async function run(job: Job) {
  const mp4 = job.kind === 'mp4'
  const rate = mp4 ? RATE * 2 : RATE
  const bitrate = mp4 ? 128_000 : 96_000
  if (!mp4) registerMp3Encoder()
  else if (!(await canEncodeAudio('aac', { numberOfChannels: 1, sampleRate: rate, bitrate }))) registerAacEncoder()

  const { target, result } = await openTarget(job.kind)
  const output = new Output({ format: mp4 ? new Mp4OutputFormat() : new Mp3OutputFormat(), target })
  output.setMetadataTags({ title: job.scene.title, album: job.scene.novel })

  const audio = new AudioSampleSource({ codec: mp4 ? 'aac' : 'mp3', bitrate })
  let video: CanvasSource | undefined
  let canvas!: OffscreenCanvas, ctx!: OffscreenCanvasRenderingContext2D
  const scene = new Scene(job.scene)
  if (mp4) {
    const H = job.height, W = (H * 16) / 9
    const vb = { 1080: 4e6, 1440: 7e6, 2160: 14e6 }[H] ?? 4e6
    if (!('VideoEncoder' in self)) throw new Error('Este navegador no puede crear vídeo. Usa Chrome, Edge, Opera, Brave o Firefox actualizados.')
    if (!(await canEncodeVideo('avc', { width: W, height: H, bitrate: vb })))
      throw new Error(`Este equipo o navegador no puede crear MP4 a ${H}p. Prueba con 1080p o con Chrome o Edge.`)
    const font = new FontFace('Figtree Variable', `url(${new URL(fontUrl, self.location.href)})`, { weight: '300 900' })
    ;(self as unknown as { fonts: FontFaceSet }).fonts.add(await font.load())
    canvas = new OffscreenCanvas(W, H)
    ctx = canvas.getContext('2d', { alpha: false })!
    video = new CanvasSource(canvas, { codec: 'avc', bitrate: vb, keyFrameInterval: 4 })
    output.addVideoTrack(video, job.fps ? { frameRate: job.fps } : undefined)
  }
  output.addAudioTrack(audio)
  await output.start()

  const total = job.starts[job.segs.length]
  let samples = 0 // reloj exacto del audio
  const fps = job.fps || 20
  let frame = 0
  let sent = -1
  let last = 0
  for (let i = 0; i < job.segs.length; i++) {
    const s = job.segs[i]
    let pcm = await getAudio(job.chapter, s.key)
    if (!pcm) throw new Error('Falta parte del audio. Vuelve a pulsar descargar para regenerarlo.')
    const voice = pcm.length / RATE
    if (mp4) pcm = upsample2(pcm)
    const data = new Int16Array(pcm.length + Math.round(s.pause * RATE) * (mp4 ? 2 : 1))
    data.set(pcm)
    const t0 = samples / rate
    // En trozos de ~1 s, para que audio y vídeo queden bien intercalados
    for (let o = 0; o < data.length; o += rate) {
      const part = data.slice(o, o + rate)
      const sample = new AudioSample({ data: part, format: 's16', numberOfChannels: 1, sampleRate: rate, timestamp: (samples + o) / rate })
      await audio.add(sample)
      sample.close()
      if (!video) continue
      const until = (samples + o + part.length) / rate
      for (; frame / fps < until; frame++) {
        const t = frame / fps
        const changed = scene.draw(ctx, canvas.width, canvas.height, t, total, s.text, Math.min(1, Math.max(0, t - t0) / voice), frame === 0)
        if (!job.fps && !changed && t - sent < 1) continue
        sent = t
        await video.add(t, 1 / fps)
      }
    }
    samples += data.length
    if (performance.now() - last > 150) {
      last = performance.now()
      self.postMessage({ progress: samples / rate / total })
    }
  }
  // Último cuadro, para que el vídeo dure lo mismo que el audio
  const end = samples / rate - 1 / fps
  if (video && end > sent + 0.01) await video.add(end, 1 / fps)
  audio.close()
  video?.close()
  await output.finalize()
  self.postMessage({ file: await result() })
}

self.onmessage = (e: MessageEvent<Job>) =>
  run(e.data).catch((err) => {
    console.error(err)
    self.postMessage({ error: String(err?.name === 'QuotaExceededError' ? 'No queda espacio en el disco para crear el archivo.' : (err?.message ?? err)) })
  })
