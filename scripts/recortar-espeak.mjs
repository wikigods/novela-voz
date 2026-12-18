// Genera src/vendor/espeak: espeak-ng con SOLO los datos de español (e inglés, para palabras extranjeras).
// Pasa de 24 MB a ~1 MB. Uso: node scripts/recortar-espeak.mjs
// Requiere antes: npm i --no-save @echogarden/espeak-ng-emscripten
import fs from 'node:fs'
const origen = 'node_modules/@echogarden/espeak-ng-emscripten/'
const destino = 'src/vendor/espeak/'
let js = fs.readFileSync(origen + 'espeak-ng.js', 'utf8')
const data = fs.readFileSync(origen + 'espeak-ng.data')
const quiero = /espeak-ng-data\/(phondata|phonindex|phontab|intonations|es_dict|en_dict|lang\/roa\/es(-419)?|lang\/gmw\/en(-US)?)$/
const partes = []
const lista = []
let pos = 0
const re = /\{filename:"([^"]+)",start:(\d+),end:(\d+)\}/g
for (const [, nombre, a, b] of js.matchAll(re)) {
  if (!quiero.test(nombre)) continue
  const trozo = data.subarray(+a, +b)
  partes.push(trozo)
  lista.push(`{filename:"${nombre}",start:${pos},end:${(pos += trozo.length)}}`)
}
js = js.replace(/\{filename:"[^"]+",start:\d+,end:\d+\}(,\{filename:"[^"]+",start:\d+,end:\d+\})*/, lista.join(','))
js = js.replace(/remote_package_size:\d+/, `remote_package_size:${pos}`)
// La parte exclusiva de Node no hace falta en el navegador y confunde al empaquetador.
js = js.replace('const{createRequire}=await import("module");', 'const createRequire=null;')
fs.mkdirSync(destino, { recursive: true })
fs.writeFileSync(destino + 'espeak-ng.js', js)
fs.writeFileSync(destino + 'espeak-ng.data', Buffer.concat(partes))
fs.copyFileSync(origen + 'COPYING', destino + 'COPYING')
console.log(`${lista.length} archivos, ${(pos / 1e6).toFixed(2)} MB`)
