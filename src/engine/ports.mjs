/**
 * For a config's `start()`: a server of its own on a port nobody uses. Taking over whatever answers
 * on a fixed port photographs the app of another git worktree without anybody noticing.
 */
import { execFileSync, spawn } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Problem } from '../problem.mjs'

const FIRST = 47600
const LAST = 47999
/** @type {string[]} */
const held = []
process.on('exit', () => held.forEach((f) => rmSync(f, { force: true })))

/** Is a capture of this number still running? @param {number} pid */
export function alive(pid) {
  try {
    return pid > 0 && process.kill(pid, 0)
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM'
  }
}

/** A server may take a minute to open its port, and meanwhile another capture must not get it too. */
function hold(/** @type {number} */ port) {
  const file = join(tmpdir(), `project-atlas-port-${port}`)
  for (let i = 0; i < 2; i++)
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' })
      held.push(file)
      return true
    } catch {
      try {
        if (alive(Number(readFileSync(file, 'utf8')))) return false
        rmSync(file, { force: true })
      } catch {
        // Somebody else was faster, or may not read it.
      }
    }
  return false
}

/** Windows lets one bind 127.0.0.1 while a server on all addresses has the port, so somebody has to knock. */
const taken = (/** @type {number} */ port) => new Promise((done) => {
  const s = connect({ port, host: '127.0.0.1' })
  s.once('connect', () => (s.destroy(), done(true))).once('error', () => done(false)).setTimeout(1000, () => (s.destroy(), done(true)))
})

/**
 * A port nobody uses. The first free one of a range and not any: an address or a QR code on a
 * picture would otherwise differ in every capture. @returns {Promise<number>}
 */
export async function freePort() {
  for (let port = FIRST; port <= LAST; port++) {
    const free = await new Promise((done) => {
      const s = createServer()
      s.once('error', () => done(false)).listen(port, '127.0.0.1', () => s.close(() => done(true)))
    })
    if (free && !(await taken(port)) && hold(port)) return port
  }
  throw new Problem(`No port from ${FIRST} to ${LAST} is free.`)
}

const answers = (/** @type {string} */ url) =>
  fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) }).then(async (r) => (await r.body?.cancel(), r.status < 500), () => false)

/** The same port at the machine's other name for itself: a server may listen on only one of them. */
const twin = (/** @type {string} */ url) => {
  const u = new URL(url)
  const other = { '127.0.0.1': '[::1]', '[::1]': '127.0.0.1' }[u.hostname]
  return other ? url.replace(u.hostname, other) : null
}

/**
 * Runs a command and waits until `url` answers. Refuses when something answers there already.
 * @param {string} command as typed in a terminal
 * @param {{ url: string, cwd?: string, env?: Record<string, string>, seconds?: number,
 *   log?: (line: string) => void, signal?: AbortSignal, died?: (why: string, said: string) => void }} o
 *   `died`: the server had answered, and then ended by itself
 * @returns {Promise<{ stop: () => void }>}
 */
export async function startServer(command, { url, cwd, env, seconds = 120, log = () => {}, signal, died }) {
  if (await answers(url)) throw new Problem(`Something is already running at ${url}, perhaps a server left over from a capture that was killed. Stop it, or take another port with freePort(), so the atlas shows this checkout's app and no other.`)
  const other = twin(url)
  const foreign = !!other && (await answers(other))
  signal?.throwIfAborted()
  const windows = process.platform === 'win32'
  const child = spawn(command, { cwd, env: { ...process.env, ...env }, shell: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (said = (said + d).slice(-3000)))
  let over = false
  let stopping = false
  child.once('exit', () => (over = true)).once('error', (e) => ((said += e.message), (over = true)))
  const stop = () => {
    stopping = true
    process.off('exit', stop)
    signal?.removeEventListener('abort', stop)
    if (over || !child.pid) return
    // The command is a shell around the server: its whole tree has to go.
    try {
      if (windows) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(-child.pid, 'SIGTERM')
    } catch {
      // Already gone.
    }
  }
  process.on('exit', stop)
  signal?.addEventListener('abort', stop)
  log(`Waiting for ${url}`)
  let elsewhere = 0
  for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
    signal?.throwIfAborted()
    if (over) break
    if (await answers(url)) {
      // The command may end and leave its server running, so only one that is silent has died.
      child.once('exit', async (code, by) => {
        if (!stopping && !(await answers(url)) && !stopping) died?.(`The server stopped (${by ?? `exit ${code}`})`, said.trim())
      })
      return { stop }
    }
    // Some servers open both one after the other, so not at the first sight.
    if (other && !foreign && (await answers(other)) && ++elsewhere > 10) break
    await new Promise((r) => setTimeout(r, 200))
  }
  stop()
  const what = over ? 'The server stopped'
    : elsewhere ? `The server answers at ${other}, not at ${url}. Many take the address as an option, Vite as --host ${new URL(url).hostname.replace(/[[\]]/g, '')}`
    : `The server did not answer at ${url} within ${seconds} s`
  throw new Problem(`${what}\n  ${command}\n${said.trim()}`)
}
