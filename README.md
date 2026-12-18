# Novela en voz

Convierte capítulos de novela en audio y vídeo con la voz `es_MX-claude-high` de Piper, **dentro del navegador**.
No hay servidor: textos, imágenes y audio se quedan en el equipo de cada persona. No usa ningún CDN.

## Uso en local

```
npm install
npm run dev      # http://localhost:5178
npm run build    # versión final en dist/
npm run preview  # probar dist/ en http://localhost:4178
```

## Cómo está hecho

| Archivo | Qué hace |
| --- | --- |
| `src/text.ts` | Limpia el texto, separa capítulos, frases y subtítulos |
| `src/tts.ts`, `src/tts.worker.ts` | Voz Piper con varios procesos en paralelo |
| `src/narrator.ts` | Reproducción y generación anticipada |
| `src/player.ts` | Video.js 8 con una fuente propia, gestos y vista previa |
| `src/scene.ts` | Dibuja imagen, subtítulos y marca de agua (igual en pantalla y en el MP4) |
| `src/export.worker.ts` | Crea el MP3 y el MP4 |
| `public/voice/` | Modelo de voz (63 MB) |

- `localStorage`: posición de cada capítulo y ajustes. `IndexedDB`: textos, imágenes y audio generado.
- Seguridad: el texto nunca se interpreta como HTML, las imágenes se recodifican y la página aplica una CSP estricta.

## Publicar

El flujo `.github/workflows/pages.yml` compila y publica al subir a `main`.
En el repositorio: Settings → Pages → Source → **GitHub Actions**.

## Licencias de terceros

- Voz `es_MX-claude-high`: Apache-2.0 (según su ficha en rhasspy/piper-voices)
- espeak-ng (`src/vendor/espeak`): **GPL-3.0**. Un sitio público que lo incluye debe ofrecer su código fuente con licencia compatible.
- Video.js: Apache-2.0 · Bootstrap, ONNX Runtime: MIT · Mediabunny: MPL-2.0 · Figtree, Literata: OFL-1.1
