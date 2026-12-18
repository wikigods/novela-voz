import { defineConfig } from 'vite'

// base './' => funciona igual en local, en un dominio propio o en usuario.github.io/repositorio/
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 },
  worker: { format: 'es' },
  optimizeDeps: {
    exclude: ['onnxruntime-web', '@mediabunny/mp3-encoder', '@mediabunny/aac-encoder'],
    include: ['mediabunny', 'video.js/core'],
  },
  server: { port: 5178 },
  preview: { port: 4178 },
})
