/** A read-only file server for this machine: folders mounted under prefixes, longest prefix first. */
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'

const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css; charset=utf-8',
  json: 'application/json', png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg',
  gif: 'image/gif', avif: 'image/avif', ico: 'image/x-icon', svg: 'image/svg+xml', woff2: 'font/woff2',
  woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf',
}

/** A drive's root already ends in a separator. */
const within = (/** @type {string} */ dir, /** @type {string} */ file) => file === dir || file.startsWith(dir.endsWith(sep) ? dir : dir + sep)

/**
 * @param {Record<string, string>} mounts `{ '/after/': '/home/…/.out' }`
 * @param {{ port?: number }} [o]
 */
export async function serve(mounts, { port = 0 } = {}) {
  const roots = Object.entries(mounts)
    .map(([at, dir]) => /** @type {const} */ ([at, resolve(dir)]))
    .sort((a, b) => b[0].length - a[0].length)
  const server = createServer(async (req, res) => {
    const no = (/** @type {number} */ code) => res.writeHead(code).end()
    // Another site's page may resolve its own name to this address and read along.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return no(403)
    if (req.method !== 'GET' && req.method !== 'HEAD') return no(405)
    let path
    try {
      path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    } catch {
      return no(400)
    }
    const root = roots.find(([at]) => path.startsWith(at))
    if (!root) return no(404)
    let file = resolve(join(root[1], path.slice(root[0].length)))
    if (!within(root[1], file)) return no(403)
    let s = await stat(file).catch(() => null)
    if (s?.isDirectory()) s = await stat((file = join(file, 'index.html'))).catch(() => null)
    if (!s) return no(404)
    // A link in the folder may lead out of it.
    const [home, real] = await Promise.all([root[1], file].map((f) => realpath(f).catch(() => null)))
    if (!home || !real || !within(home, real)) return no(403)
    file = real
    res.writeHead(200, {
      'content-type': TYPES[/** @type {keyof typeof TYPES} */ (extname(file).slice(1).toLowerCase())] ?? 'application/octet-stream',
      'content-length': s.size,
      'cache-control': 'no-cache',
      // A sandboxed frame has no origin of its own, and its fonts are fetched with CORS. Fonts
      // only: any website can make such a frame and would read the rest.
      ...(/\.(woff2?|ttf|otf)$/i.test(file) ? { 'access-control-allow-origin': 'null' } : {}),
      // In a frame the viewer tells the page around it about the atlas, so no other site may be that page.
      // Everything but the viewer itself is somebody else's markup, and opened by its address it has this origin.
      ...(/\.(html|svg)$/i.test(file) ? { 'content-security-policy': `frame-ancestors 'self'${root[0] === '/' ? '' : "; script-src 'none'; object-src 'none'; form-action 'none'"}` } : {}),
    })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).on('error', () => res.destroy()).pipe(res)
  })
  await new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', () => done(null)))
  const at = /** @type {import('node:net').AddressInfo} */ (server.address())
  return {
    url: `http://127.0.0.1:${at.port}`,
    close: () => new Promise((done) => (server.closeAllConnections(), server.close(() => done(null)))),
  }
}
