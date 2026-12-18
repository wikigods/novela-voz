/** IndexedDB del propio navegador: textos, imágenes y audio ya generado. Nada sale del equipo. */
export interface Chapter { id: string; novel: string; title: string; text: string; order: number }
export interface Img { id: string; novel: string; blob: Blob; order: number }
export const RATE = 22050

let opening: Promise<IDBDatabase> | undefined
function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((res, rej) => {
    const r = indexedDB.open('novela-voz', 1)
    r.onupgradeneeded = () => {
      const d = r.result
      d.createObjectStore('chapters', { keyPath: 'id' })
      d.createObjectStore('images', { keyPath: 'id' })
      d.createObjectStore('audio') // `${capítulo}:${frase}` -> Int16 PCM
      d.createObjectStore('dur') // misma clave -> nº de muestras
    }
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  }))
}
const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
const done = (t: IDBTransaction) =>
  new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error) })

export async function all<T>(store: 'chapters' | 'images'): Promise<T[]> {
  const d = await open()
  return ((await req(d.transaction(store).objectStore(store).getAll())) as (T & { order: number })[]).sort((a, b) => a.order - b.order)
}
export async function put(store: 'chapters' | 'images', ...items: object[]) {
  const t = (await open()).transaction(store, 'readwrite')
  for (const x of items) t.objectStore(store).put(x)
  await done(t)
}
export async function del(store: 'chapters' | 'images', id: string) {
  const t = (await open()).transaction(store, 'readwrite')
  t.objectStore(store).delete(id)
  await done(t)
}

const range = (chapter: string) => IDBKeyRange.bound(chapter + ':', chapter + ':\uffff')
export async function durations(chapter: string): Promise<Map<string, number>> {
  const s = (await open()).transaction('dur').objectStore('dur')
  const [k, v] = await Promise.all([req(s.getAllKeys(range(chapter))), req(s.getAll(range(chapter)))])
  return new Map(k.map((key, i) => [String(key).slice(chapter.length + 1), v[i] as number]))
}
export async function getAudio(chapter: string, key: string): Promise<Int16Array<ArrayBuffer> | undefined> {
  const b = await req((await open()).transaction('audio').objectStore('audio').get(`${chapter}:${key}`))
  return b && new Int16Array(b as ArrayBuffer)
}
export async function putAudio(chapter: string, key: string, pcm: Int16Array<ArrayBuffer>) {
  const t = (await open()).transaction(['audio', 'dur'], 'readwrite')
  t.objectStore('audio').put(pcm.buffer, `${chapter}:${key}`)
  t.objectStore('dur').put(pcm.length, `${chapter}:${key}`)
  await done(t)
}
export async function clearAudio(chapter?: string, keep?: Set<string>) {
  const t = (await open()).transaction(['audio', 'dur'], 'readwrite')
  for (const n of ['audio', 'dur']) {
    const s = t.objectStore(n)
    if (!chapter) s.clear()
    else if (!keep) s.delete(range(chapter))
    else req(s.getAllKeys(range(chapter))).then((ks) => ks.forEach((k) => keep.has(String(k).slice(chapter.length + 1)) || s.delete(k)))
  }
  await done(t)
}
