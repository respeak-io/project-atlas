/**
 * What the screens looked like at every commit somebody captured: the store of the captures so far, in the
 * repository's own git folder, so all its worktrees share it and no commit ever holds it.
 *
 * Every capture adds a record: which commit it shows, and which version of each screen. A version is the frozen
 * page and not its picture, about a tenth of the size, and what stayed the same is stored once (docs/history.md).
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import { launch } from './browser.mjs'
import { differ } from './differ.mjs'
import { git, gitPath, sweep } from './elsewhere.mjs'
import { shrink } from './finish.mjs'
import { givenOf, keyOf } from './made.mjs'
import { Problem } from './problem.mjs'
import { redraw, viewOf } from './redraw.mjs'
import { serve } from './serve.mjs'
import { writeWhole } from './write.mjs'

/** Set for a capture in a copy of the repository: whoever started it knows the commit, and keeps it. */
export const OFF = 'ATLAS_PAST_OFF'
/** Megabytes, when the config does not say. */
const LIMIT = 100
/** From this share of differing pixels on, in percent, a frozen page does not show what its picture does. */
const FAR = 5
/** More changed files than this, and nobody looks for the commit they went into. */
const MANY = 2000
/** So many commits after the one a capture was made on may hold what was not committed then. */
const AHEAD = 20
const HOUR = 3_600_000
const VERSION = 1

/**
 * @typedef {import('./format.mjs').Atlas} Atlas
 * @typedef {import('./format.mjs').Screen} Screen
 * @typedef {Omit<Atlas, 'format' | 'screens' | 'capturedAt' | 'commit' | 'branch' | 'failed'>} About  an atlas without its screens
 * @typedef {{ screen: Omit<Screen, 'shot' | 'thumb' | 'page' | 'spots'>, page: string, uses: string[], assets: Record<string, string>, spots: string,
 *   touch: boolean, scale: number, pic?: string }} Version
 *   How a screen looked. The strings are names of objects. `uses`: what `page` has inside. `pic`: a small picture, where the page
 *   does not show what the screen did
 * @typedef {Record<string, [version: string, shot: string]>} List  by screen. `shot`: the content of its picture, hashed
 * @typedef {{ v: number, at: string, commit: string, tree: string | null, on?: string, dirty: Record<string, string | null> | 'many' | null, loose?: string[],
 *   key: string | null, given: string | null, branch: string | null, full: boolean, screens: string, count: number, taken: number,
 *   gone: string[], failed: { journey: string, device: string }[], about: string, pin?: boolean, back?: boolean }} Entry
 *   One capture. `tree`: of its commit, when nothing was uncommitted. `dirty`: the files that were not as in it, by their
 *   content; null when there were none. `loose`: those of them git did not know. `on`: the commit it was made on, when `commit` is the
 *   one that later held those files. `full`: a screen that is not in it was not there. `gone`: the same, for some. `back`: made to look
 *   back, so it is not how the app looks now
 * @typedef {{ commit: string, dirty: Entry['dirty'], loose: string[] }} Stand  what a checkout holds
 */

const sha = (/** @type {string | Buffer} */ v, length = 24) => createHash('sha256').update(v).digest('hex').slice(0, length)
/** The content of a picture's file. @param {string} file */
export const shotOf = (file) => sha(readFileSync(file), 16)
const TEXT = /\.(css|svg|json|html)$/
/** Pictures inside the markup: an app that draws documents may have the same one in many pages. */
const INLINE = /(data:[\w.+/-]+;base64,)([A-Za-z0-9+/]{2000,}={0,2})/g
const HOLE = /atlasdata:([0-9a-f]{24})/g
const NAMES = /[0-9a-f]{16}\.\w+/g

/** What git says, given something to read. @param {string} cwd @param {string} input @param {string[]} args */
const gitWith = (cwd, input, ...args) => execFileSync('git', args, { cwd, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 1e9, windowsHide: true })

/**
 * What a checkout holds beside its commit, or null without git. The config's own folder does not count.
 * @param {string} file the config @returns {Stand | null}
 */
export function standOf(file) {
  try {
    const root = dirname(file)
    const top = git(root, 'rev-parse', '--show-toplevel')
    const own = gitPath(top, root)
    if (!own) return null
    const commit = git(root, 'rev-parse', 'HEAD')
    const found = git(top, 'status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--', '.', `:(exclude,literal)${own}`).split('\0').filter(Boolean).map((l) => ({ loose: l.startsWith('??'), path: l.slice(3) }))
    if (!found.length) return { commit, dirty: null, loose: [] }
    if (found.length > MANY) return { commit, dirty: 'many', loose: [] }
    const there = found.filter((f) => lstatSync(join(top, f.path), { throwIfNoEntry: false })?.isFile())
    const blobs = there.length ? gitWith(top, there.map((f) => f.path).join('\n'), 'hash-object', '--stdin-paths').split('\n') : []
    const of = new Map(there.map((f, i) => [f.path, blobs[i]]))
    return { commit, dirty: Object.fromEntries(found.map((f) => [f.path, of.get(f.path) ?? null])), loose: found.filter((f) => f.loose).map((f) => f.path) }
  } catch {
    return null
  }
}

/** @param {string} path @param {string[]} [paths] `history.paths` @returns {boolean} */
const counts = (path, paths) => !paths?.length || paths.some((p) => path === p || path.startsWith(`${p.replace(/\\/g, '/').replace(/\/$/, '')}/`))

/** Whether a capture shows its commit and nothing else, as far as a screen can tell. @param {Entry} e @param {string[]} [paths] */
export const isClean = (e, paths) => !e.dirty || (e.dirty !== 'many' && !Object.keys(e.dirty).some((p) => counts(p, paths)))

/** The store of a config, or null where there is no git. @param {string} file the config @param {import('./engine/config.mjs').History} [history] */
export function pastOf(file, history = {}) {
  try {
    const root = dirname(file)
    const own = gitPath(git(root, 'rev-parse', '--show-toplevel'), root)
    if (!own) return null
    const name = own.replaceAll('/', '+') + (basename(file) === 'atlas.config.mjs' ? '' : `+${basename(file)}`)
    return new Past(join(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'atlas', name), file, own, history)
  } catch {
    return null
  }
}

export class Past {
  /** @param {string} dir @param {string} file the config @param {string} own its folder, as git writes it @param {import('./engine/config.mjs').History} history */
  constructor(dir, file, own, history) {
    this.dir = dir
    this.file = file
    this.own = own
    this.history = history
    /** @type {Map<string, Map<string, string | null>>} */
    this.between = new Map()
    /** @type {string | undefined} */
    this.top = undefined
    /** Objects that were read and are as they should be. @type {Set<string>} */
    this.sound = new Set()
  }

  // ---- objects: named by content, never changed ----

  /** @param {string} name */
  at(name) {
    return join(this.dir, 'objects', name.slice(0, 2), name.slice(2))
  }

  /** @param {string | Buffer} data @param {boolean} text packed, if it is */
  put(data, text) {
    const name = sha(data)
    const file = this.at(name + (text ? '.br' : ''))
    if (this.touch(name) && this.read(name)) return name
    mkdirSync(dirname(file), { recursive: true })
    writeWhole(file, text ? brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: 22 } }) : data)
    return name
  }

  /** Marks an object as in use, so that nobody who clears up meanwhile takes it for left over. False when it is not there. @param {string} name */
  touch(name) {
    for (const file of [this.at(name), `${this.at(name)}.br`])
      try {
        utimesSync(file, new Date(), new Date())
        return true
      } catch {
        // The other one, then.
      }
    return false
  }

  /** @param {string} name @returns {Buffer | null} null when it is missing or damaged */
  read(name) {
    const file = this.at(name)
    try {
      const data = existsSync(file) ? readFileSync(file) : brotliDecompressSync(readFileSync(`${file}.br`))
      return sha(data) === name ? data : null
    } catch {
      return null
    }
  }

  /** @param {string} name @returns {Buffer} */
  get(name) {
    const data = this.read(name)
    if (!data) throw new Problem(`The history of captures is damaged: ${this.at(name)}* is missing or cannot be read. \`npx atlas history\` lists the captures; a new capture of the same screens writes it again.`)
    return data
  }

  /** A version with everything it needs, or null when some of it is missing or damaged. @param {string} name @param {boolean} [use] marks all of it as in use @returns {Version | null} */
  whole(name, use = true) {
    const good = (/** @type {string} */ o) => {
      if (!this.sound.has(o) && !this.read(o)) return false
      this.sound.add(o)
      return !use || this.touch(o)
    }
    try {
      const v = /** @type {Version} */ (this.json(name))
      return [name, v.page, v.spots, ...v.uses, ...Object.values(v.assets), ...(v.pic ? [v.pic] : [])].every(good) ? v : null
    } catch {
      return null
    }
  }

  /** @param {any} value */
  putJson = (value) => this.put(JSON.stringify(value), true)
  /** @param {string} name @returns {any} */
  json = (name) => JSON.parse(this.get(name).toString('utf8'))

  /** @param {string} name of a page @returns {string} */
  page = (name) => this.get(name).toString('utf8').replace(HOLE, (_, inner) => this.get(inner).toString('base64'))

  // ---- records ----

  /** All captures, the oldest first. One that cannot be read is left out. @returns {(Entry & { file: string })[]} */
  entries() {
    const dir = join(this.dir, 'captures')
    return (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith('.json')).flatMap((f) => {
      try {
        const e = JSON.parse(readFileSync(join(dir, f), 'utf8'))
        return e.v === VERSION ? [{ ...e, file: f }] : []
      } catch {
        return []
      }
    }).sort((a, b) => a.at.localeCompare(b.at))
  }

  /** Whether there are captures of another version. */
  strange() {
    const dir = join(this.dir, 'captures')
    return (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith('.json')).some((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), 'utf8')).v !== VERSION
      } catch {
        return false
      }
    })
  }

  /** @param {Entry & { file: string }} entry */
  save({ file, ...entry }) {
    mkdirSync(join(this.dir, 'captures'), { recursive: true })
    writeWhole(join(this.dir, 'captures', file), JSON.stringify(entry))
  }

  /**
   * Adds a capture. Whatever goes wrong here, the capture itself is whole.
   * @param {string} dir the atlas
   * @param {{ stand: Stand, atlas: Atlas, taken?: string[], gone?: string[], full: boolean, failed?: Entry['failed'], branch?: string | null, back?: boolean, log: (line: string) => void }} o
   *   `taken`: the screens that are new in it, all when it does not say. `back`: somebody looked back at an earlier commit
   */
  async add(dir, { stand, atlas, taken = atlas.screens.map((s) => s.id), gone = [], full, failed = atlas.failed, branch = atlas.branch, back = false, log }) {
    const file = `${atlas.capturedAt.replace(/[^\dTZ]/g, '')}.json`
    if (this.history.keep === false || existsSync(join(this.dir, 'captures', file))) return
    const all = this.entries()
    /** The versions there are, by screen and picture. @type {Map<string, string>} */
    const known = new Map()
    for (const list of new Set(all.map((e) => e.screens)))
      for (const [id, [version, shot]] of Object.entries(/** @type {List} */ (this.read(list) ? this.json(list) : {}))) known.set(`${id} ${shot}`, version)
    /** @type {List} */
    const list = {}
    /** @type {Map<string, { name: string, inner: string[] }>} */
    const assets = new Map()
    const asset = (/** @type {string} */ name) => {
      const had = assets.get(name)
      if (had) return had
      const from = join(dir, 'assets', name)
      if (!existsSync(from)) return null
      const data = readFileSync(from)
      const got = { name: this.put(data, TEXT.test(name)), inner: /** @type {string[]} */ (name.endsWith('.css') ? (data.toString('utf8').match(NAMES) ?? []) : []) }
      assets.set(name, got)
      return got
    }
    /** @type {{ id: string, shot: string, version: Version, page: string }[]} */
    const fresh = []
    for (const id of taken) {
      const s = atlas.screens.find((x) => x.id === id)
      if (!s?.page) continue
      const { shot, thumb, page, spots, ...screen } = s
      const hash = shotOf(join(dir, shot))
      const had = known.get(`${id} ${hash}`)
      const old = had && this.whole(had)
      if (old && String([old.screen.size.w, old.screen.size.h, old.screen.window]) === String([s.size.w, s.size.h, s.window])) {
        // The same picture: what differs in the page is an id or the like.
        list[id] = [this.putJson({ ...old, screen }), hash]
        continue
      }
      const text = readFileSync(join(dir, page), 'utf8')
      const uses = new Set()
      const packed = text.replace(INLINE, (whole, head, data) => {
        const bytes = Buffer.from(data, 'base64')
        if (bytes.toString('base64') !== data) return whole
        const name = this.put(bytes, false)
        uses.add(name)
        return `${head}atlasdata:${name}`
      })
      /** @type {Version['assets']} */
      const needs = {}
      const need = (/** @type {string[]} */ names) => {
        for (const n of names) {
          const got = n in needs ? null : asset(n)
          if (!got) continue
          needs[n] = got.name
          need(got.inner)
        }
      }
      need(text.match(NAMES) ?? [])
      fresh.push({ id, shot: hash, page, version: {
        screen, page: this.put(packed, true), uses: [.../** @type {Set<string>} */ (uses)], assets: needs, spots: this.put(readFileSync(join(dir, spots)), true),
        touch: !!atlas.devices[s.device]?.touch, scale: 2,
      } })
    }
    await this.prove(dir, atlas, fresh)
    for (const { id, shot, version } of fresh) list[id] = [this.putJson(version), shot]
    const { format, screens, capturedAt, commit, branch: _, failed: __, ...about } = atlas
    let tree = null
    if (!stand.dirty)
      try {
        tree = git(dirname(this.file), 'rev-parse', `${stand.commit}^{tree}`)
      } catch {
        // Then it is only found by its commit.
      }
    this.save({
      file, v: VERSION, at: capturedAt, commit: stand.commit, tree, dirty: stand.dirty, ...(stand.loose.length ? { loose: stand.loose } : {}),
      key: keyOf(this.file), given: givenOf(this.file, this.history.copy), branch, full, screens: this.putJson(list), count: atlas.screens.length, taken: Object.keys(list).length,
      ...(back ? { back } : {}), gone, failed: failed.map(({ journey, device }) => ({ journey, device })), about: this.putJson(about),
    })
    this.trim(log)
  }

  /**
   * Draws every new page once and gives those a small picture that do not show what the screen's own picture does: a focus
   * ring is nothing, but a page that hangs on a rule only the running app fulfils is another page.
   * @param {string} dir @param {Atlas} atlas @param {{ id: string, page: string, version: Version }[]} fresh
   */
  async prove(dir, atlas, fresh) {
    if (!fresh.length) return
    await sweep(tmpdir(), /^atlas-(?:drawn|known)-(\d+)-/)
    const temp = mkdtempSync(join(tmpdir(), `atlas-drawn-${process.pid}-`))
    const browser = await launch()
    const files = await serve({ '/atlas/': dir, '/drawn/': temp })
    try {
      const look = await browser.newPage()
      await look.goto(`${files.url}/none`).catch(() => {})
      const widths = new Map()
      for (const { id } of fresh) {
        const s = /** @type {Screen} */ (atlas.screens.find((x) => x.id === id))
        widths.set(id, await look.evaluate(async (u) => (await createImageBitmap(await (await fetch(u)).blob())).width, `/atlas/${s.shot}`))
      }
      const jobs = fresh.map((f) => {
        const s = /** @type {Screen} */ (atlas.screens.find((x) => x.id === f.id))
        f.version.scale = widths.get(f.id) / s.size.w
        return { f, s, url: `${files.url}/atlas/${f.page}`, view: viewOf(s, atlas.devices[s.device]), scale: f.version.scale, file: join(temp, `${f.id}.png`) }
      })
      await redraw(browser, jobs, async (job) => {
        const { f, s } = /** @type {typeof jobs[0]} */ (job)
        const got = await look.evaluate(differ, [{ url: `/atlas/${s.shot}`, width: s.size.w, varies: s.varies }, { url: `/drawn/${f.id}.png`, width: s.size.w, varies: s.varies }])
        rmSync(job.file, { force: true })
        if (got.broken === undefined && got.share <= FAR) return
        const { thumb } = await look.evaluate(shrink, { src: `/atlas/${s.shot}`, width: s.size.w, whole: false })
        f.version.pic = this.put(Buffer.from(thumb, 'base64'), false)
      })
    } finally {
      await browser.close()
      await files.close()
      rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
    }
  }

  /**
   * What is not the same in two commits, without the config's folder. A file that is gone is null.
   * @param {string} from @param {string} to @returns {Map<string, string | null>}
   */
  changes(from, to) {
    const key = `${from} ${to}`
    const had = this.between.get(key)
    if (had) return had
    this.top ??= git(dirname(this.file), 'rev-parse', '--show-toplevel')
    const parts = from === to ? [] : git(this.top, 'diff-tree', '-r', '-z', '--no-renames', from, to).split('\0')
    /** @type {Map<string, string | null>} */
    const now = new Map()
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [, , , blob, state] = parts[i].split(' ')
      if (!parts[i + 1].startsWith(`${this.own}/`) && counts(parts[i + 1], this.history.paths)) now.set(parts[i + 1], state === 'D' ? null : blob)
    }
    this.between.set(key, now)
    return now
  }

  /** The files that count and were not committed when it was captured. @param {Pick<Entry, 'dirty'>} e @returns {string[]} */
  work = ({ dirty }) => (dirty && dirty !== 'many' ? Object.keys(dirty).filter((p) => counts(p, this.history.paths)) : [])

  /**
   * Whether a capture of uncommitted work shows what the checkout holds right now.
   * @param {Entry} e @param {Stand} stand
   */
  isNow(e, stand) {
    const { dirty } = e
    const [mine, open] = [this.work(e), this.work(stand)]
    if (!dirty || dirty === 'many' || !stand.dirty || stand.dirty === 'many' || !open.length) return false
    const now = this.changes(e.commit, stand.commit)
    if ([...now.keys()].some((p) => !mine.includes(p))) return false
    const left = mine.filter((p) => !now.has(p) || now.get(p) !== dirty[p])
    return left.length === open.length && left.every((p) => /** @type {Record<string, string | null>} */ (stand.dirty)[p] === dirty[p])
  }

  /**
   * Captures of work that was not committed then: the commit that holds just that work since is theirs, for good. Files git
   * did not know may lie around for ever, so with nothing but those left over the answer is one for now: they are named with
   * it, and as soon as one of them is committed it holds no longer.
   * @param {string[]} line commits, the oldest first
   * @returns {Map<string, { commit: string, loose: string[] }>} by the record's file
   */
  settle(line) {
    const place = new Map(line.map((c, i) => [c, i]))
    const tip = /** @type {string} */ (line.at(-1))
    /** @type {Map<string, { commit: string, loose: string[] }>} */
    const forNow = new Map()
    for (const e of this.entries()) {
      const { dirty } = e
      const mine = this.work(e)
      const from = place.get(e.commit)
      if (!dirty || dirty === 'many' || !mine.length || from === undefined) continue
      const loose = new Set(e.loose)
      let into = mine.every((p) => loose.has(p)) ? e.commit : null
      let left = mine
      for (const to of line.slice(from + 1, from + 1 + AHEAD)) {
        const now = this.changes(e.commit, to)
        if (!now.size) continue
        // A commit with something else in it is not what was captured, and neither is any after it.
        if ([...now.keys()].some((p) => !mine.includes(p))) break
        const open = mine.filter((p) => !now.has(p) || dirty[p] !== now.get(p))
        if (open.length && (!open.every((p) => !now.has(p) && loose.has(p)) || open.length >= left.length)) continue
        into = to
        left = open
        if (!open.length) break
      }
      if (!into) continue
      if (left.length) {
        if (!git(/** @type {string} */ (this.top ??= git(dirname(this.file), 'rev-parse', '--show-toplevel')), 'log', '-1', '--format=%H', tip, 'HEAD', `^${into}`, '--', ...left.map((p) => `:(top,literal)${p}`))) forNow.set(e.file, { commit: into, loose: left })
        continue
      }
      const { loose: _, ...rest } = e
      const tree = mine.length === Object.keys(dirty).length ? git(dirname(this.file), 'rev-parse', `${into}^{tree}`) : null
      this.save({ ...rest, on: e.commit, commit: into, tree, dirty: null })
    }
    return forNow
  }

  // ---- how much there is ----

  /** Every object of a capture. @param {Entry} e @param {Map<string, string[]>} seen */
  parts(e, seen) {
    const of = (/** @type {string} */ name, /** @type {() => string[]} */ inner) => {
      const had = seen.get(name)
      if (had) return had
      const all = [name]
      try {
        all.push(...inner())
      } catch {
        // Damaged: what it had is of no use to anybody through it.
      }
      seen.set(name, all)
      return all
    }
    return new Set([e.about, ...of(e.screens, () => Object.values(/** @type {List} */ (this.json(e.screens))).flatMap(([v]) => of(v, () => {
      const x = /** @type {Version} */ (this.json(v))
      return [x.page, x.spots, ...x.uses, ...Object.values(x.assets), ...(x.pic ? [x.pic] : [])]
    })))])
  }

  /** @returns {{ name: string, size: number, at: number, file: string }[]} */
  objects() {
    const dir = join(this.dir, 'objects')
    return (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }) : []).filter((f) => f.isFile()).flatMap((f) => {
      const path = join(f.parentPath, f.name)
      const s = statSync(path, { throwIfNoEntry: false })
      return s ? [{ name: basename(f.parentPath) + f.name.replace(/\.br$/, ''), size: s.size, at: s.mtimeMs, file: path }] : []
    })
  }

  size = () => this.objects().reduce((sum, o) => sum + o.size, 0)

  /** Above the limit the oldest captures go, but none that is pinned, and none since the last full one, which are how the app looks now. @param {(line: string) => void} log */
  trim(log) {
    const limit = (this.history.limit ?? LIMIT) * 1e6
    const objects = this.objects()
    let size = objects.reduce((sum, o) => sum + o.size, 0)
    if (size <= limit) return
    const all = this.entries()
    // Another version of this has captures here as well, and only it knows what they need.
    if (this.strange()) return log(`  The history is above its limit of ${limit / 1e6} MB, but some of it is from another version of project-atlas, so nothing is cleared`)
    const last = Math.max(all.findLastIndex((e) => e.full && !e.back), all.every((e) => e.back || !e.full) ? all.findLastIndex((e) => e.full) : -1)
    const seen = new Map()
    const left = new Map(all.map((e) => [e, this.parts(e, seen)]))
    const sizes = new Map(objects.map((o) => [o.name, o.size]))
    /** @type {Map<string, number>} */
    const uses = new Map()
    for (const parts of left.values()) for (const p of parts) uses.set(p, (uses.get(p) ?? 0) + 1)
    let gone = 0
    for (const [i, e] of all.entries()) {
      if (size <= limit) break
      if (e.pin || last < 0 || i === last || (i > last && !e.back)) continue
      rmSync(join(this.dir, 'captures', e.file), { force: true })
      gone++
      for (const p of /** @type {Set<string>} */ (left.get(e))) {
        const n = (uses.get(p) ?? 1) - 1
        uses.set(p, n)
        if (!n) size -= sizes.get(p) ?? 0
      }
    }
    // Somebody else may be adding a capture, and names its objects only at the end.
    const old = Date.now() - HOUR
    for (const o of objects) if (!uses.get(o.name) && o.at < old && (statSync(o.file, { throwIfNoEntry: false })?.mtimeMs ?? old) < old) rmSync(o.file, { force: true })
    if (gone) log(`  The history was above its limit of ${limit / 1e6} MB: ${gone} of its oldest captures ${gone === 1 ? 'is' : 'are'} gone`)
  }
}
