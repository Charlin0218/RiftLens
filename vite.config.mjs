import { readFileSync } from 'node:fs'

import { unzipSync } from 'fflate'
import { defineConfig } from 'vite'

function championArt() {
  const archive = new URL('./assets/splashes.zip', import.meta.url)
  const images = unzipSync(readFileSync(archive), {
    filter: ({ name }) => /^\d+\.jpg$/.test(name),
  })
  const portraits = unzipSync(
    readFileSync(new URL('./assets/portraits.zip', import.meta.url)),
    {
      filter: ({ name }) => /^champion[0-9]+[.]png$/.test(name),
    },
  )
  const loadout = unzipSync(
    readFileSync(new URL('./assets/loadout.zip', import.meta.url)),
    { filter: ({ name }) => /^(item|spell|perk)\d+\.png$/.test(name) },
  )
  Object.assign(images, portraits, loadout)
  return {
    name: 'riftlens-champion-art',
    configureServer(server) {
      server.middlewares.use('/splashes', (request, response, next) => {
        const name = request.url?.slice(1)
        if (!name || !Object.hasOwn(images, name)) return next()
        response.setHeader(
          'Content-Type',
          name.endsWith('.png') ? 'image/png' : 'image/jpeg',
        )
        response.end(images[name])
      })
    },
    generateBundle() {
      for (const [name, source] of Object.entries(images)) {
        this.emitFile({ type: 'asset', fileName: 'splashes/' + name, source })
      }
    },
  }
}

export default defineConfig({
  plugins: [championArt()],
  // Only the pure text validator is shared with the CommonJS desktop build.
  esbuild: { include: [/\.(m?ts|[jt]sx)$/, /\/desktop\/message-text\.cts$/] },
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        ongoing: 'ongoing.html',
        respawn: 'respawn.html',
      },
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/zod/')) return 'validation'
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id))
            return 'react'
        },
      },
    },
  },
})
