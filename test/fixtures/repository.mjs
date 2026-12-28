import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CLI = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url))

/** A repository of its own, with the time of each commit in our hands. @param {string} dir */
export function repository(dir) {
  mkdirSync(dir, { recursive: true })
  let hour = 0
  const git = (/** @type {string[]} */ ...a) => execFileSync('git', ['-c', 'user.name=Sam', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.autocrlf=false', ...a], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_DATE: `2026-12-01T${String(hour).padStart(2, '0')}:00:00Z`, GIT_COMMITTER_DATE: `2026-12-01T${String(hour).padStart(2, '0')}:00:00Z` },
  }).trimEnd()
  const write = (/** @type {Record<string, string>} */ files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text)
    }
  }
  git('init', '-q')
  return {
    dir, git, write,
    /** @param {string} subject @param {Record<string, string>} files */
    commit(subject, files) {
      hour++
      write(files)
      git('add', '.')
      git('commit', '-q', '--allow-empty', '-m', subject)
      return git('rev-parse', '--short=8', 'HEAD')
    },
  }
}

export const atlas = (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {NodeJS.ProcessEnv} */ env = {}) =>
  new Promise((/** @type {(r: { code: number | null, text: string }) => void} */ done) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ...env } })
    let text = ''
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (text += d))
    p.on('close', (code) => done({ code, text }))
  })

export const SERVER = `import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
createServer((req, res) => {
  const page = 'pages' + req.url + '.html'
  const there = existsSync(new URL(page, import.meta.url))
  res.writeHead(there ? 200 : 404, { 'content-type': 'text/html' })
  res.end('<!doctype html><html lang="en"><title>x</title><body style="margin:0"><main style="min-height:300px">' + (there ? read(page) : '<h1>Nothing here</h1>') + '</main>' + read('footer.html') + '</body></html>')
}).listen(process.env.PORT, '127.0.0.1')
`
export const footer = (/** @type {string} */ text, color = '#dddddd') => `<footer style="background:${color};height:120px;font-size:30px">${text}</footer>`
export const PAGES = ['home', 'shop', 'about', 'contact', 'news']
export const CONFIG = `export default {
  product: 'Fixture', audit: false,
  devices: { phone: { label: 'Phone', width: 390, height: 600 } },
  areas: [{ id: 'main', name: 'Main' }],
  screens: ${JSON.stringify(PAGES)}.map((id) => ({ id, title: id, area: 'main', group: 'G', path: '/' + id })),
  history: { copy: ['secret.txt'] },
  async start({ freePort, startServer }) {
    const port = await freePort()
    await startServer('node server.mjs', { url: 'http://127.0.0.1:' + port + '/home', env: { PORT: String(port) }, seconds: 30 })
    return 'http://127.0.0.1:' + port
  },
}
`
