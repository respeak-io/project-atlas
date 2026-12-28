/**
 * Another commit, captured in a copy of the repository in the system's temp folder. The user's checkout,
 * branches, worktrees and stash are only read.
 */
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive } from './engine/ports.mjs'
import { readAtlas } from './finish.mjs'
import { Problem } from './problem.mjs'

const CLI = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const TEMP = 'atlas-at-'
const WINDOWS = process.platform === 'win32'
/** How long a capture that was told to stop may take before it is ended. */
const GRACE = 10_000

/** Set while a git hook runs. In the copy they would lead git back to the user's repository. */
const LEADS_BACK = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|PREFIX|NAMESPACE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i
const plain = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !LEADS_BACK.test(k))), GIT_OPTIONAL_LOCKS: '0' })

/** @param {string} cwd @param {string[]} args @returns {string} */
export const git = (cwd, ...args) => execFileSync('git', ['-c', 'log.showSignature=false', ...args], { cwd, env: plain(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1e9, windowsHide: true }).trimEnd()

/** What git answers, or nothing where it has no answer. @param {string} cwd @param {string[]} args */
const lines = (cwd, ...args) => {
  try {
    return git(cwd, ...args).split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/** As git writes it, seen from the top of the repository. @param {string} top @param {string} path */
export const gitPath = (top, path) => relative(realpathSync.native(top), realpathSync.native(path)).replaceAll('\\', '/')

/** What of the config's folder is no part of the config: captures and installed packages. @param {string} path */
export const isOutput = (path) => /^(\.out.*|node_modules)$/i.test(basename(path)) || (existsSync(join(path, 'atlas.json')) && existsSync(join(path, 'screens')))

/** @param {AbortSignal} [signal] */
export function unlessStopped(signal) {
  if (signal?.aborted) throw new Problem('Stopped. Captures that were finished stay.')
}

/** @type {Set<import('node:child_process').ChildProcess>} */
const running = new Set()
process.on('exit', () => running.forEach(end))

/** The command may be a shell around the real one: the whole tree has to go. @param {import('node:child_process').ChildProcess} child */
function end(child) {
  if (!child.pid || child.exitCode !== null) return
  try {
    if (WINDOWS) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else process.kill(child.spawnargs.includes(CLI) ? child.pid : -child.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
}

/**
 * @param {string} command @param {string[] | null} args null for a line as typed in a terminal
 * @param {{ cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal }} o
 * @returns {Promise<{ code: number | null, text: string, errors: string }>}
 */
function run(command, args, { cwd, env, signal }) {
  unlessStopped(signal)
  // A capture that is asked to stop takes its server with it. Closing the channel would do, but then `close` never comes.
  const capture = !!args?.includes(CLI)
  return new Promise((done, fail) => {
    const child = spawn(command, args ?? [], { cwd, env, shell: !args, detached: !WINDOWS && !capture, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', ...(capture ? [/** @type {const} */ ('ipc')] : [])] })
    running.add(child)
    let [text, errors] = ['', '']
    child.stdout?.on('data', (d) => (text = (text + d).slice(-200_000)))
    child.stderr?.on('data', (d) => (errors = (errors + d).slice(-20_000)))
    /** @type {NodeJS.Timeout | undefined} */
    let late
    const halt = () => {
      if (!capture) return end(child)
      if (child.connected) child.send('stop', () => {})
      late = setTimeout(() => end(child), GRACE)
    }
    signal?.addEventListener('abort', halt)
    const over = () => {
      running.delete(child)
      clearTimeout(late)
      signal?.removeEventListener('abort', halt)
    }
    child.once('error', (e) => (over(), fail(new Problem(`${command}: ${e.message}`))))
    child.once('close', (code) => {
      over()
      try {
        unlessStopped(signal)
        done({ code, text, errors })
      } catch (e) {
        fail(e)
      }
    })
  })
}

const tail = (/** @type {string} */ text, lines = 12) => text.replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').slice(-lines).map((l) => `  ${l.trimEnd()}`).join('\n')

/**
 * One capture as a process of its own: the config and everything it imports are read anew.
 * @param {{ cwd: string, file: string, out: string, only?: string[], workers?: number, env?: NodeJS.ProcessEnv, signal?: AbortSignal }} o
 */
export async function shoot({ cwd, file, out, only = [], workers, env = plain(), signal }) {
  const begun = Date.now()
  const { code, text, errors } = await run(process.execPath, [CLI, 'capture', ...only, '--config', file, '--out', out, ...(workers ? ['--workers', String(workers)] : [])], { cwd, env, signal })
  const atlas = existsSync(join(out, 'atlas.json')) ? readAtlas(out) : null
  // It also ends with 1 when only some journeys broke off. Then the atlas is a new one all the same.
  if (!atlas || (code && Date.parse(atlas.capturedAt) < begun)) throw new Problem(tail(errors.trim() || text))
  return atlas
}

/** Gone, also when a server that was just stopped still holds a file. @param {string} dir */
async function remove(dir) {
  for (let i = 0; ; i++)
    try {
      return await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch (e) {
      if (i >= 10) throw e
      await new Promise((r) => setTimeout(r, 1000))
    }
}

/** Folders that runs left behind which were ended the hard way. @param {string} dir @param {RegExp} name its first group is the number of the process */
export async function sweep(dir, name) {
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    const pid = Number(name.exec(f)?.[1])
    if (pid && pid !== process.pid && !alive(pid)) await remove(join(dir, f)).catch(() => {})
  }
}

/** @param {string} from @param {string} to */
const copyConfig = (from, to) => cpSync(from, to, {
  recursive: true,
  // A link stays what it says: made absolute, it would lead back to the user's checkout.
  verbatimSymlinks: true,
  filter: (path) => path === from || !isOutput(path),
})

const LOCKS = /[\t/](pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?)$/

/** What installing runs of the project itself, in that order. @param {string} dir */
function scriptsOf(dir) {
  try {
    const { scripts = {} } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    // `npm run install` brings the ones before and after it along.
    return [...(scripts.install ? ['install'] : ['preinstall', 'postinstall']), 'prepare'].filter((s) => scripts[s])
  } catch {
    return []
  }
}

/** What a project's lockfile says about how to install it. @param {string} dir @returns {string | null} */
export function installIn(dir) {
  const has = (/** @type {string} */ f) => existsSync(join(dir, f))
  if (has('pnpm-lock.yaml')) return 'pnpm install --frozen-lockfile --prefer-offline'
  if (has('package-lock.json') || has('npm-shrinkwrap.json')) return 'npm ci --prefer-offline --no-audit --no-fund'
  if (has('yarn.lock')) return /^__metadata:/m.test(readFileSync(join(dir, 'yarn.lock'), 'utf8')) ? 'yarn install --immutable' : 'yarn install --frozen-lockfile --prefer-offline --non-interactive'
  if (has('bun.lock') || has('bun.lockb')) return 'bun install --frozen-lockfile'
  return null
}

/**
 * `node_modules/.bin` of the user's checkout is in the PATH of every package script, and more variables
 * name folders in it. In the copy each means the same place there.
 * @param {NodeJS.ProcessEnv} env @param {string} from @param {string} to
 */
export function moved(env, from, to) {
  const path = [...new Set([resolve(from), realpathSync.native(from)])].map((p) => p.split(/[\\/]/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]')).join('|')
  const all = new RegExp(`(?<![\\w.-])(?:${path})(?=[\\\\/;:,"']|$)`, WINDOWS ? 'gi' : 'g')
  return Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v?.replace(all, () => to)]))
}

export class Elsewhere {
  /** @type {string | null} The folder in temp, once something is in it. */
  dir = null
  /** @type {string | null} */
  sha = null
  /** What the packages in the copy were installed from. @type {string | null} */
  installed = null
  /** Files installing wrote beside node_modules, generated code for instance. @type {Set<string>} */
  generated = new Set()

  /**
   * @param {{ top: string, file: string, cwd: string, history?: import('./engine/config.mjs').History, workers?: number,
   *   signal?: AbortSignal, log: (line: string) => void }} o
   *   `top`: the repository. `file`: the config. `cwd`: where atlas was started, both inside of it
   */
  constructor({ top, file, cwd, history = {}, workers, signal, log }) {
    this.top = top
    this.history = history
    this.workers = workers
    this.signal = signal
    this.log = log
    this.own = gitPath(top, dirname(file))
    this.config = basename(file)
    this.from = dirname(file)
    this.cwd = gitPath(top, cwd)
    // Through a junction or a drive of its own the folder has another name, and the PATH has that one.
    const seen = resolve(cwd, ...this.cwd.split('/').filter(Boolean).map(() => '..'))
    this.seen = realpathSync.native(seen) === realpathSync.native(top) ? seen : top
  }

  /** Of the copy. */
  get repo() {
    return join(/** @type {string} */ (this.dir), basename(this.top) || 'repo')
  }

  /** @param {string[]} args */
  async git(...args) {
    // Nobody's hooks: they are meant for the user's own checkout.
    const { code, errors } = await run('git', ['-c', `core.hooksPath=${join(/** @type {string} */ (this.dir), 'none')}`, '-c', 'advice.detachedHead=false', ...args], { cwd: existsSync(this.repo) ? this.repo : /** @type {string} */ (this.dir), env: plain(), signal: this.signal })
    if (code) throw new Problem(`git ${args[0]} did not work in the copy:\n${tail(errors)}`)
  }

  async open() {
    await sweep(tmpdir(), new RegExp(`^${TEMP}(\\d+)-\\w+$`))
    // Its real name: a build that compares paths would otherwise take one folder for two.
    this.dir = realpathSync.native(mkdtempSync(join(tmpdir(), `${TEMP}${process.pid}-`)))
    process.on('exit', this.leave)
    // As it is now, for all commits: the search may take long, and somebody may go on working.
    copyConfig(this.from, join(this.dir, 'config'))
    await this.git('clone', '--quiet', '--shared', '--no-checkout', ...(WINDOWS ? ['-c', 'core.longpaths=true'] : []), '--', git(this.top, 'rev-parse', '--path-format=absolute', '--git-common-dir'), this.repo)
    // Of a partial clone some files are only on the server.
    const remotes = lines(this.top, 'config', '--get-regexp', '^remote\\..*\\.promisor$').filter((l) => l.endsWith(' true')).map((l) => l.slice('remote.'.length, -'.promisor true'.length))
    for (const [i, name] of remotes.entries()) {
      const filter = lines(this.top, 'config', '--get', `remote.${name}.partialclonefilter`)[0]
      for (const [k, v] of [['url', git(this.top, 'remote', 'get-url', name)], ['promisor', 'true'], ...(filter ? [['partialclonefilter', filter]] : [])]) await this.git('config', `remote.lender${i}.${k}`, v)
    }
  }

  /** What is there and not in the commit, whole folders as one. */
  loose() {
    const mine = [`${this.own}/`, ...(this.history.copy ?? []).map((p) => p.replace(/\\/g, '/').replace(/\/$/, ''))]
    return git(this.repo, 'ls-files', '--others', '--directory', '-z').split('\0')
      .filter((f) => f && !/(^|\/)node_modules\/?$/.test(f) && !mine.some((m) => f === m || f === `${m}/` || f.startsWith(m.endsWith('/') ? m : `${m}/`)))
  }

  /** Puts the copy at a commit, with the config of today and the packages of then. @param {string} sha */
  async goTo(sha) {
    if (this.sha === sha) return
    if (!this.dir) await this.open()
    this.sha = null
    const { dir, repo, own, history } = this
    const home = join(repo, own)
    // An old commit may have a link where this one has a folder, and what it leads to is not the copy's.
    const realFolders = (/** @type {string} */ path) => {
      let at = repo
      for (const part of path.split('/').filter(Boolean)) {
        const s = lstatSync((at = join(at, part)), { throwIfNoEntry: false })
        if (!s) return
        if (!s.isDirectory()) return rmSync(at, { recursive: true, force: true })
      }
    }
    const clear = () => {
      realFolders(own)
      for (const f of existsSync(home) ? readdirSync(home) : []) if (f !== 'node_modules') rmSync(join(home, f), { recursive: true, force: true, maxRetries: 5 })
    }
    if (existsSync(join(repo, '.git/index'))) {
      // What another commit's build left would be photographed when this one's does not run.
      for (const f of this.loose()) {
        if (this.generated.has(f)) continue
        // The config's folder goes with it, and the packages in there.
        if (`${own}/`.startsWith(f)) this.installed = null
        await remove(join(repo, f))
      }
    }
    clear()
    await this.git('checkout', '--quiet', '--force', '--detach', sha)
    clear()
    copyConfig(join(/** @type {string} */ (dir), 'config'), home)
    for (const f of history.copy ?? []) {
      // Without a filter, Node leaves links inside the folder that lead back to the user's checkout.
      realFolders(f.replace(/\\/g, '/'))
      mkdirSync(dirname(join(repo, f)), { recursive: true })
      cpSync(join(this.top, f), join(repo, f), { recursive: true, dereference: true, filter: (path) => existsSync(path) })
    }
    realFolders(this.cwd)
    mkdirSync(join(repo, this.cwd), { recursive: true })
    await this.install()
    this.sha = sha
  }

  async install() {
    const { install } = this.history
    if (install === false) return
    let [where, commands] = [join(this.repo, this.cwd), [install ?? []].flat()]
    if (install === undefined)
      for (let at = join(this.repo, this.own); ; at = dirname(at)) {
        const command = installIn(at)
        if (command) [where, commands] = [at, [command]]
        if (command || at === this.repo) break
      }
    if (!commands.length) return
    const locks = git(this.repo, 'ls-files', '--stage', '-z').split('\0').filter((l) => LOCKS.test(l)).join('\n') + commands
    // Generated code may belong to the commit before, and lie in node_modules where nobody sees it.
    if (install === undefined && this.installed === locks && !this.generated.size) {
      const own = scriptsOf(where)
      if (!own.length) return
      // `npm ci` would take all packages away and put them back, a minute or more for each commit.
      if (commands[0].startsWith('npm ')) commands = own.map((s) => `npm run ${s}`)
    }
    this.installed = null
    const before = new Set(this.loose())
    for (const command of commands) {
      const { code, text, errors } = await run(command, null, { cwd: where, env: { ...this.env(), CI: 'true', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }, signal: this.signal })
      if (code) throw new Problem(`${command} did not work:\n${tail(`${text}\n${errors}`)}`)
    }
    for (const f of this.loose()) if (!before.has(f)) this.generated.add(f)
    this.installed = locks
  }

  env() {
    return moved(plain(), this.seen, this.repo)
  }

  /**
   * @param {string} sha @param {string} out @param {string[]} [only] parts of the ids of journeys and screens
   * @returns {Promise<import('./format.mjs').Atlas>}
   */
  async shoot(sha, out, only) {
    await this.goTo(sha)
    return shoot({ cwd: join(this.repo, this.cwd), file: join(this.repo, this.own, this.config), out, only, workers: this.workers, env: { ...this.env(), ATLAS_PAST_OFF: '1' }, signal: this.signal })
  }

  /** Ended before `close`. What still holds a file then, the next run removes. */
  leave = () => {
    running.forEach(end)
    try {
      if (this.dir) rmSync(this.dir, { recursive: true, force: true })
    } catch {
      // Not now, then.
    }
  }

  async close() {
    process.off('exit', this.leave)
    if (!this.dir) return
    await remove(this.dir).catch((e) => this.log(`! ${this.dir} could not be removed (${e.code ?? e.message}). The next run tries again.`))
    this.dir = null
  }
}
