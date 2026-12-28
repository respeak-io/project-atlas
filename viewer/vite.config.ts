import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

/** The live page is a sandboxed frame without an origin of its own, and its fonts are fetched with CORS. As in src/serve.mjs. */
const fonts: Plugin = {
  name: 'atlas-fonts',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.headers.origin === 'null' && /\.(woff2?|ttf|otf)(\?|$)/.test(req.url ?? '')) res.setHeader('access-control-allow-origin', 'null')
      next()
    })
  },
}

/** Whoever copies the built viewer copies the licence of its icons too. */
const notices: Plugin = {
  name: 'atlas-notices',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: readFileSync(new URL('../THIRD-PARTY-NOTICES', import.meta.url)) })
  },
}

// `base: './'`: the built viewer runs from any folder, a website's or an app's. In development the
// captures in `.data/` are served beside it; a build never contains one.
export default defineConfig(({ command }) => ({
  base: './',
  plugins: [fonts, notices],
  publicDir: command === 'serve' ? '../.data' : false,
  // `allow`: the comparison itself lies in ../src, for the command line has it too.
  server: { port: 4870, strictPort: true, host: '127.0.0.1', fs: { allow: ['..'] } },
  build: { outDir: '../dist/viewer', emptyOutDir: true },
}))
