/**
 * Opens every screen of a config in the running app and keeps of each the picture, a frozen copy of
 * the page (freeze.mjs), an audit (audit.mjs) and what can be pressed on it (spots.mjs). Between two
 * pictures it listens to what is pressed (presses.mjs), so a click becomes an edge of the atlas.
 *
 * Everything is written beside the atlas and moved into place at the end: stopped halfway, the
 * earlier atlas is still whole.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'playwright'
import { launch } from '../browser.mjs'
import { finish, readAtlas } from '../finish.mjs'
import { brief, Problem } from '../problem.mjs'
import { standalone } from '../standalone.mjs'
import { Assets, settled } from './assets.mjs'
import { audit } from './audit.mjs'
import { check, folder, goodId, SHOT } from './config.mjs'
import { alike } from './edges.mjs'
import { freeze } from './freeze.mjs'
import { collectParts } from './parts.mjs'
import { alive, freePort, startServer } from './ports.mjs'
import { recordPresses } from './presses.mjs'
import { growWindow, lowerBars, raiseBars, scrollAtOnce, settle, trackRequests } from './settle.mjs'
import { collectSpots } from './spots.mjs'
import { boxes, collectVaries, MOST, varyingRules, whole } from './varies.mjs'

/**
 * @typedef {import('../format.mjs').Screen} Screen
 * @typedef {import('../format.mjs').Spot} Spot
 * @typedef {import('./config.mjs').Config} Config
 * @typedef {import('playwright').Page} Page
 * @typedef {{ journey: string, device: string, from: string, to: string, label: string | null,
 *   kind: 'link' | 'button' | null, rect: import('../format.mjs').Rect | null, where?: string, pressed?: string }} Step
 *   `journey` and `device` say whose step it is: capturing that one again replaces it. `where`: the
 *   address the button was pressed at, when `from` is a picture taken elsewhere. `pressed`: what was
 *   pressed last, when that is not on the picture and the step has no button; empty when nothing was.
 * @typedef {{ device: string, actor: string | null, locale: string, theme: 'light' | 'dark',
 *   notes: string[], note: (text: string, path?: string) => void, calm: import('./settle.mjs').Calm,
 *   shot: { id: string, where: string } | null, jumped: boolean, touched: boolean, presses: Press[],
 *   refused: { status: number, path: string } | null,
 *   opener: Promise<Pick<Standing, 'shot' | 'jumped' | 'presses'> & { of: Standing } | null> }} Standing
 *   Where a page is on its way. `jumped`: it went to an address since the last picture. `touched`:
 *   something was pressed at the address that picture shows. `refused`: the server
 *   answered the page itself with an error. `opener`: how the page that opened this
 *   one stood then.
 * @typedef {import('./presses.mjs').Press} Press
 * @typedef {{ job: any, device: string }} Unit
 */

/** The app crashed or never came up. Tried again, never kept. */
class Broken extends Error {}
class Stopped extends Problem {}

/** Settles with the work, or throws at once when the run is stopped. @template T @param {AbortSignal | undefined} signal @param {() => T | Promise<T>} work @returns {Promise<T>} */
const unlessStopped = (signal, work) => new Promise((done, fail) => {
  const halt = () => fail(new Stopped('Stopped.'))
  if (signal?.aborted) return halt()
  signal?.addEventListener('abort', halt)
  new Promise((ok) => ok(work())).then(/** @type {any} */ (done), fail).finally(() => signal?.removeEventListener('abort', halt))
})

const said = (/** @type {unknown} */ e) => String(e instanceof Error ? e.message : e).replace(/\x1b\[[0-9;]*m/g, '')

/**
 * @param {Config} config
 * @param {{ out: string, only?: string[], known?: import('../format.mjs').Atlas, workers?: number, root?: string, signal?: AbortSignal,
 *   log?: (line: string) => void }} o
 *   `only`: parts of journey or screen ids; the other screens of the atlas stay. `known`: an atlas
 *   that says which journey passes which screen, when `out` has none. `root`: a folder in
 *   the product's repository, for the commit.
 */
export async function capture(config, { out, only = [], known, workers = config.workers ?? 6, root = process.cwd(), signal, log = console.log }) {
  check(config, log)
  const before = earlier(out, only, log)
  const units = choose(config, only, before ?? known ?? null)
  const stage = openStage(out)
  /** @type {import('playwright').Browser | null} */
  let browser = null
  const halt = () => void browser?.close().catch(() => {})
  signal?.addEventListener('abort', halt)
  /** @type {{ stop: () => void }[]} */
  const servers = []
  /** Why the app's server ended in the middle. @type {string | null} */
  let dead = null
  try {
    const own = await unlessStopped(signal, () => config.start?.({
      freePort,
      startServer: async (command, o) => {
        const s = await startServer(command, {
          log, signal, ...o,
          died: (why, said) => {
            dead ??= why
            log(`✗ ${why}. Its last words:\n${said.split('\n').slice(-8).map((l) => `    ${l}`).join('\n')}`)
          },
        })
        servers.push(s)
        return s
      },
    }))
    const base = typeof own === 'string' ? own : config.base
    if (!base) throw new Problem('start() has to answer with the address of the app it started, or the config needs a base.')
    browser = await launch({ args: [`--lang=${config.locale ?? 'en-US'}`] }) // native date fields follow it, not the context
    const memo = new Map()
    /** @type {import('./config.mjs').World} */
    const world = {
      base, browser, request, memo, data: undefined,
      once: (key, make) => (memo.has(key) || memo.set(key, make()), memo.get(key)),
    }
    world.data = await unlessStopped(signal, () => config.setup?.(world))
    const run = new Run(config, world, stage, out, log)
    const queue = [...units]
    await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, queue.length)) }, async () => {
      for (let u = queue.shift(); u; u = queue.shift()) {
        if (signal?.aborted) return
        if (dead) run.failed.push({ journey: u.job.id, device: u.device, error: dead })
        else await run.unit(u, signal)
      }
    }))
    if (signal?.aborted) throw new Stopped('Stopped. The earlier atlas, if there was one, is unchanged.')
    if (!run.screens.size) {
      const why = run.failed.slice(0, 5).map((f) => `  ${f.journey} ${f.device}: ${f.error.split('\n')[0]}`).join('\n')
      throw new Problem(`No screen could be captured, so nothing was written.\n${why}`)
    }
    const atlas = await assemble(config, { run, before, units, out, stage, base, root, signal, log })
    const idle = units.length === every(config).length ? (config.varies || []).filter((s) => !run.varied.has(s)) : []
    if (idle.length) log(`! varies: covers nothing on any screen: ${idle.join(', ')}`)
    const none = units.length === every(config).length ? Object.keys(config.parts || {}).filter((name) => !run.parted.has(name)) : []
    if (none.length) log(`! parts: found on no screen: ${none.join(', ')}`)
    const now = new Set(atlas.screens.map((s) => s.id))
    return {
      atlas, fresh: run.screens.size, failed: run.failed,
      taken: atlas.screens.filter((s) => run.screens.has(s.id)).map((s) => s.id), gone: (before?.screens ?? []).map((s) => s.id).filter((id) => !now.has(id)), full: units.length === every(config).length,
    }
  } catch (e) {
    if (signal?.aborted && !(e instanceof Stopped)) throw new Stopped('Stopped. The earlier atlas, if there was one, is unchanged.')
    throw e
  } finally {
    signal?.removeEventListener('abort', halt)
    await browser?.close().catch(() => {})
    try {
      await config.stop?.()
    } catch (e) {
      log(`! stop(): ${said(e)}`)
    }
    for (const s of servers) s.stop()
    rmSync(stage, { recursive: true, force: true, maxRetries: 5 })
  }
}

/** The atlas a filtered run adds to. A full run replaces whatever is there. */
function earlier(/** @type {string} */ out, /** @type {string[]} */ only, /** @type {(l: string) => void} */ log) {
  if (!existsSync(join(out, 'atlas.json'))) return null
  try {
    return readAtlas(out)
  } catch (e) {
    if (only.length) throw new Problem(`The atlas in ${out} cannot be added to (${said(e)}). Capture everything once, without a filter.`)
    log(`! the atlas in ${out} cannot be read and will be replaced`)
    return null
  }
}

/** @param {Config} config @returns {Unit[]} */
const every = (config) => [...(config.journeys ?? []), ...(config.screens ?? [])].flatMap((job) =>
  (job.on ?? Object.keys(config.devices)).map((device) => ({ job, device })))

/** @param {Config} config @param {string[]} only @param {import('../format.mjs').Atlas | null} before @returns {Unit[]} */
function choose(config, only, before) {
  const all = every(config)
  if (!only.length) return all
  // Which journey passes a screen is known from its `shots`, or from the last time.
  const passed = (before?.screens ?? []).filter((s) => only.some((f) => s.id.includes(f)))
  const units = all.filter(({ job, device }) =>
    [`${job.id}--${device}`, ...(/** @type {any} */ (job).shots ?? []).map((/** @type {string} */ s) => `${s}--${device}`)].some((id) => only.some((f) => id.includes(f))) ||
    passed.some((s) => s.journey === job.id && (s.device === device || !(job.on ?? Object.keys(config.devices)).includes(s.device))))
  if (!units.length) throw new Problem(`Nothing matches ${only.join(', ')}. There are:\n${all.map((u) => `  ${u.job.id}--${u.device}`).slice(0, 40).join('\n')}${all.length > 40 ? '\n  …' : ''}`)
  return units
}

const STAGE = '.atlas-next'
/** What a capture leaves in a folder, also one that did not get far. */
const OWN = [STAGE, 'atlas.json', 'screens', 'assets', 'failed', 'steps.json', 'made.json', 'diff.json', 'commits', '.DS_Store', 'Thumbs.db', 'desktop.ini']

/** A folder beside the atlas's own, on the same disk so that moving is renaming. */
function openStage(/** @type {string} */ out) {
  const others = existsSync(out) && !existsSync(join(out, 'atlas.json')) ? readdirSync(out).filter((f) => !OWN.includes(f)) : []
  if (others.length) throw new Problem(`${out} is no atlas and has other files in it (${others.slice(0, 3).join(', ')}${others.length > 3 ? ', …' : ''}). Name an empty folder.`)
  mkdirSync(out, { recursive: true })
  const stage = join(out, STAGE)
  const owner = join(stage, 'pid')
  if (existsSync(owner)) {
    const pid = Number(readFileSync(owner, 'utf8'))
    if (alive(pid)) throw new Problem(`Another capture (process ${pid}) is writing to ${out}. Wait for it, or delete ${stage} if it is long gone.`)
  }
  rmSync(stage, { recursive: true, force: true, maxRetries: 5 })
  mkdirSync(stage, { recursive: true })
  writeFileSync(owner, String(process.pid))
  return stage
}

class Run {
  /** @type {Map<string, Screen>} */
  screens = new Map()
  /** @type {Map<string, Spot[]>} */
  spots = new Map()
  /** @type {Step[]} */
  steps = []
  /** @type {import('../format.mjs').Atlas['failed']} */
  failed = []
  /** Units that went through to the end. @type {Set<string>} */
  done = new Set()
  /** Who takes which screen: two journeys may pass the same one. The one that comes first in the config, whoever is there first. @type {Map<string, { by: string, rank: number, ok: Promise<boolean> }>} */
  claims = new Map()
  /** Every id as first written: on most Windows and macOS disks `Home` and `home` are one folder. @type {Map<string, string>} */
  names = new Map()
  /** @type {Set<string>} */
  hanging = new Set()
  /** The selectors of `varies` that cover something somewhere, or that are none. @type {Set<string>} */
  varied = new Set()
  /** The same for the names of `parts`. @type {Set<string>} */
  parted = new Set()
  /** Pictures of a page the server answered with an error. @type {Map<string, string>} */
  refused = new Map()
  /** By language. @type {Map<string, import('./varies.mjs').Rule[]>} */
  rules = new Map()

  /** @param {Config} config @param {import('./config.mjs').World} world @param {string} stage @param {string} out @param {(line: string) => void} log */
  constructor(config, world, stage, out, log) {
    this.config = config
    this.world = world
    this.stage = stage
    this.out = out
    this.log = log
    this.assets = new Assets(join(stage, 'assets'))
    this.order = every(config).map((u) => `${u.job.id}--${u.device}`)
  }

  /** @param {Unit} u @param {AbortSignal} [signal] */
  async unit({ job, device }, signal) {
    const name = `${job.id}--${device}`
    const t0 = Date.now()
    /** @type {Map<string, Step>} */
    const steps = new Map()
    const shots = new Set()
    for (let attempt = 1; ; attempt++) {
      const way = new Way(this, job, device)
      try {
        await way.walk()
        // What an earlier attempt saw and this one did not is no part of the way.
        for (const id of shots) if (!way.shots.has(id)) this.drop(id, name)
        this.steps.push(...way.steps)
        this.done.add(name)
        this.log(`✓ ${job.id} ${device} · ${way.shots.size} (${((Date.now() - t0) / 1000).toFixed(1)} s)`)
        return
      } catch (e) {
        if (signal?.aborted) return
        for (const id of way.shots) shots.add(id)
        for (const s of way.steps) steps.set(`${s.from} ${s.to}`, s)
        const again = e instanceof Broken ? attempt < 3 : attempt <= (this.config.retries ?? 0)
        const short = brief(said(e))
        this.log(`${again ? '↻' : '✗'} ${job.id} ${device}: ${short}${again ? ', trying again' : ''}`)
        if (again) continue
        this.steps.push(...steps.values())
        this.failed.push({ journey: job.id, device, error: said(e).slice(0, 600) })
        if (shots.size) this.log(`  kept the ${shots.size} screens before that`)
        return
      } finally {
        await way.close()
      }
    }
  }

  drop(/** @type {string} */ id, /** @type {string} */ by) {
    if (this.claims.get(id)?.by !== by) return
    this.screens.delete(id)
    this.spots.delete(id)
    this.claims.delete(id)
  }
}

/** One attempt at one journey on one device. */
class Way {
  /** @type {Step[]} */
  steps = []
  /** @type {Set<string>} */
  shots = new Set()
  /** @type {Set<string>} */
  passed = new Set()
  /** @type {import('playwright').BrowserContext[]} */
  contexts = []
  /** @type {WeakMap<Page, Standing>} */
  pages = new WeakMap()

  /** @param {Run} run @param {any} job @param {string} device */
  constructor(run, job, device) {
    this.run = run
    this.job = job
    this.device = device
    this.name = `${job.id}--${device}`
    this.rank = run.order.indexOf(this.name)
    this.locale = job.locale ?? run.config.locale ?? 'en-US'
  }

  async walk() {
    const { job, device, run: { world } } = this
    const page = await this.open()
    const go = (/** @type {string} */ path, p = page) => p.goto(new URL(path, world.base).href)
    const hands = { page, go, open: this.open, world, device }
    try {
      if (job.run) return void (await job.run({ ...hands, shot: (/** @type {string} */ id, /** @type {string} */ title, o = {}) => this.shot(page, id, title, o) }))
      await go(typeof job.path === 'function' ? await job.path(world) : job.path)
      if (job.setup) {
        await this.settle(page, {})
        await job.setup(hands)
      }
      const { from, fold, still, wait, maxHeight } = job
      await this.shot(page, job.id, job.title, { ...(from === undefined ? {} : { from }), fold, still, wait, maxHeight })
    } catch (e) {
      await this.lastLook()
      throw e
    }
  }

  open = async (/** @type {string | null} */ actor = this.job.actor ?? null, /** @type {string} */ device = this.device) => {
    const { config, world } = this.run
    const d = config.devices[device]
    if (!d) throw new Error(`open(): there is no device ${device}`)
    const who = actor ? config.actors?.[actor] : undefined
    if (actor && !who) throw new Error(`open(): there is no actor ${actor}`)
    const theme = this.job.theme ?? 'light'
    const info = { actor, device, theme, locale: this.locale, world }
    const ctx = await world.browser.newContext({
      viewport: { width: d.width, height: d.height },
      isMobile: !!d.touch, hasTouch: !!d.touch, deviceScaleFactor: d.scale ?? 2,
      ...d.context,
      ...(typeof who === 'object' ? await who.context?.(world, info) : {}),
      baseURL: world.base, locale: this.locale, colorScheme: theme, reducedMotion: 'reduce',
      ...(config.timezone ? { timezoneId: config.timezone } : {}),
    })
    this.contexts.push(ctx)
    ctx.setDefaultTimeout(config.timeout ?? 15_000)
    ctx.on('page', (p) => void this.watch(p, info))
    await ctx.exposeBinding('__atlasPress', ({ page, frame }, /** @type {import('./presses.mjs').Press} */ press) => {
      const st = this.pages.get(page)
      // Inside a frame the element is on no picture: the atlas only knows the page around it.
      if (!st) return
      const p = frame === page.mainFrame() ? press : { ...press, where: '', kind: null, label: null, spot: null, late: false }
      // The events of one press together know the most: Enter in a field, then its form's button.
      const last = st.presses.at(-1)
      if (press.first || !last) st.presses.push(p)
      else if (!last.spot && (p.spot || (p.kind && !last.kind))) st.presses[st.presses.length - 1] = p
    })
    await ctx.addInitScript(recordPresses)
    await ctx.addInitScript(scrollAtOnce)
    // A start time that is the same on every run and RUNS from there. A frozen one (setFixedTime)
    // makes Vue drop clicks: it compares an event's time with the moment its handler was attached.
    const clock = this.job.clock ?? config.clock
    if (clock) await ctx.clock.setSystemTime(new Date(clock))
    // The route registered last is asked first, so the journey's own answers win.
    for (const [glob, answer] of [...Object.entries(config.stubs ?? {}), ...Object.entries(this.job.stubs ?? {})]) await stub(ctx, glob, answer)
    const page = await ctx.newPage()
    this.watch(page, info)
    await config.prepare?.(page, info)
    return page
  }

  /** @param {Page} page @param {{ actor: string | null, device: string, theme: 'light' | 'dark', locale: string }} info */
  watch(page, info) {
    let st = this.pages.get(page)
    if (st) return st
    const { expectedFailures = [], ignoreRequests = [] } = this.run.config
    const ignore = (/** @type {URL} */ url) => ignoreRequests.some((x) => (typeof x === 'string' ? url.href.includes(x) : url.pathname.search(x) >= 0))
    /** @type {string[]} */
    const notes = []
    const expected = (/** @type {string} */ text, path = '') => expectedFailures.some((x) =>
      typeof x === 'string' ? text.includes(x) : text.search(x) >= 0 || (path && path.search(x) >= 0))
    const note = (/** @type {string} */ text, path = '') => {
      const fine = expected(text, path)
      const line = text.replace(/\s+/g, ' ').slice(0, 300)
      if (!fine && !notes.includes(line)) notes.push(line)
    }
    const opener = page.opener().then((p) => {
      const by = p && this.pages.get(p)
      return by ? { of: by, shot: by.shot, jumped: by.jumped, presses: [...by.presses] } : null
    }, () => null)
    /** @type {Standing} */
    const standing = st = {
      ...info, notes, note, calm: trackRequests(page, { ignore, hanging: this.run.hanging }),
      shot: null, jumped: false, touched: false, presses: [], opener, refused: null,
    }
    this.pages.set(page, st)
    page.on('pageerror', (e) => note(`error: ${e.message}`))
    // The browser's own line about a failed request says less than the ones below.
    page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && note(`console: ${m.text()}`))
    page.on('response', (r) => {
      const { pathname } = new URL(r.url())
      // The page itself, and not something in it: then the picture shows an error.
      if (r.request().isNavigationRequest() && r.frame() === page.mainFrame() && (r.status() < 300 || r.status() >= 400))
        standing.refused = r.status() >= 400 && !expected(`${r.status()} ${r.request().method()} ${pathname}`, pathname) ? { status: r.status(), path: pathname } : null
      if (r.status() < 400) return
      note(`${r.status()} ${r.request().method()} ${pathname}`, pathname)
    })
    page.on('requestfailed', (r) => {
      const why = r.failure()?.errorText ?? ''
      if (why.includes('ERR_ABORTED')) return
      const { pathname } = new URL(r.url())
      note(`${why} ${r.method()} ${pathname}`, pathname)
    })
    const hands = /** @type {any} */ (page)
    for (const way of ['goto', 'goBack', 'goForward', 'reload']) {
      const move = hands[way].bind(page)
      hands[way] = (/** @type {any[]} */ ...a) => {
        Object.assign(standing, { jumped: true, presses: [] })
        return move(...a)
      }
    }
    return st
  }

  /** @param {Page} page @param {import('./config.mjs').ShotOptions} o */
  async settle(page, o) {
    const st = /** @type {Standing} */ (this.pages.get(page))
    const { ready, broken } = this.run.config
    for (const line of await settle(page, st.calm, { scroll: !o.fold && !o.still, wait: o.wait ?? 150, ready })) st.note(line)
    const crashed = typeof broken === 'function' ? await broken(page) : broken ? await page.locator(broken).first().isVisible() : false
    if (crashed) throw new Broken([typeof crashed === 'string' ? crashed : 'the page shows an error', ...st.notes].join('; ').slice(0, 500))
    const blank = await page.evaluate(() =>
      !document.body?.innerText.trim() && ![...document.querySelectorAll('img,svg,canvas,video,iframe,input')].some((el) => el.checkVisibility?.()))
    if (blank) throw new Broken(['the page is blank', ...st.notes].join('; ').slice(0, 500))
  }

  /** @param {Page} first @param {string} id @param {string} title @param {import('./config.mjs').ShotOptions} o */
  async shot(first, id, title, o) {
    const { run, job } = this
    const page = o.page ?? first
    const st = this.pages.get(page)
    if (!st) throw new Error(`shot ${id}: that page was not opened with open()`)
    if (!goodId(id)) throw new Error(`shot ${JSON.stringify(id)}: an id is letters, digits, dots and dashes`)
    const other = run.names.get(folder(id)) ?? id
    if (other !== id) throw new Error(`shot ${id}: there is ${other} already, and only upper and lower case tell them apart. On Windows and macOS that is one folder`)
    run.names.set(folder(id), id)
    if (o.device && o.device !== st.device) throw new Error(`shot ${id}: the page was opened as ${st.device}, not ${o.device}`)
    const odd = Object.keys(o).filter((k) => !SHOT.includes(k))
    if (odd.length) run.log(`! shot ${id}: the engine does not know ${odd.join(', ')}`)
    const area = o.area ?? job.area
    if (!run.config.areas.some((a) => a.id === area)) throw new Error(`shot ${id}: there is no area ${area}`)
    const actor = o.actor ?? st.actor
    if (actor && !run.config.actors?.[actor]) throw new Error(`shot ${id}: there is no actor ${actor}`)
    const theme = o.theme ?? job.theme ?? 'light'
    if (theme !== st.theme) await page.emulateMedia({ colorScheme: (st.theme = theme) })

    await this.settle(page, o)
    const key = `${id}--${st.device}`
    const here = await page.evaluate(where)
    await this.arrive(st, key, o, here)
    const last = st.presses.at(-1)
    // What was pressed inside a frame has no address of its own.
    const touched = last ? ['', here].includes(last.where) : !st.jumped && st.touched && st.shot?.where === here

    let claim = run.claims.get(key)
    while (claim && claim.by !== this.name && !(await claim.ok)) claim = run.claims.get(key)
    if (this.passed.has(key) || (claim && claim.by !== this.name && claim.rank < this.rank)) {
      // Known already: the way goes on from it, the picture stays the first one.
      if (!this.passed.has(key)) run.log(`  ${this.name} passes ${key}, its picture is from ${claim?.by}`)
      this.passed.add(key)
      await page.evaluate(collectSpots, { fold: !!o.fold })
    } else {
      /** @type {(ok: boolean) => void} */
      let settled = () => {}
      run.claims.set(key, { by: this.name, rank: this.rank, ok: new Promise((r) => (settled = r)) })
      try {
        const n = this.shots.size
        const got = await this.take(page, st, key, o)
        run.spots.set(key, got.spots)
        run.screens.set(key, {
          id: key, screen: id, device: st.device, theme, area, group: o.group ?? job.group ?? '', title: title || id,
          actor, locale: st.locale, path: got.path, journey: job.run ? job.id : null, n,
          size: got.size, ...(got.window ? { window: got.window } : {}), clipped: got.clipped, shot: `screens/${key}/shot.png`, thumb: `screens/${key}/thumb.webp`,
          page: `screens/${key}/page.html`, spots: `screens/${key}/spots.json`, checks: got.checks,
          notes: st.notes.splice(0), ...(got.varies.length ? { varies: got.varies } : {}), ...(got.lines.length ? { lines: got.lines } : {}), ...(got.parts ? { parts: got.parts } : {}), ...(got.modal ? { state: 'dialog' } : touched ? { state: 'pressed' } : {}),
        })
        const { refused } = st
        if (refused && new URL(page.url()).pathname === refused.path) run.refused.set(key, `${refused.status} at ${refused.path}`)
        this.shots.add(key)
        this.passed.add(key)
        settled(true)
      } catch (e) {
        if (claim && claim.by !== this.name) run.claims.set(key, claim)
        else run.claims.delete(key)
        settled(false)
        throw e
      }
    }
    Object.assign(st, { shot: { id: key, where: await page.evaluate(where) }, jumped: false, touched, presses: [] })
  }

  /**
   * How the journey got here. By itself only from the last picture of the same page (or of the page
   * that opened this one), and not at all when it went to an address since: nobody walks that way.
   * @param {Standing} st @param {string} to @param {import('./config.mjs').ShotOptions} o @param {string} here
   */
  async arrive(st, to, o, here) {
    const by = !st.shot && !st.jumped ? await st.opener : null
    const { shot, jumped } = by ?? st
    const presses = by ? [...by.presses, ...st.presses] : st.presses
    const devices = Object.keys(this.run.config.devices)
    const given = o.from === undefined ? null : [o.from ?? []].flat().map((f) => (devices.some((d) => f.endsWith(`--${d}`)) ? f : `${f}--${st.device}`))
    for (const from of given ?? (shot && !jumped ? [shot.id] : [])) {
      if (from === to) continue
      const near = !jumped && shot?.id === from
      const door = near ? doorOf(presses, shot.where, here) : null
      const last = presses.at(-1)
      /** @type {Step} */
      const step = { journey: this.job.id, device: this.device, from, to, label: null, kind: null, rect: null }
      if (door) Object.assign(step, { label: door.label, kind: door.kind, rect: { x: door.x, y: door.y, w: door.w, h: door.h } })
      // Said to come from a picture taken elsewhere: found there by what the button says (`anchor`).
      else if (given && !near && last?.label) Object.assign(step, { label: last.label, kind: last.kind, where: last.where })
      else if (near) step.pressed = last ? last.label || 'something that is no button or link' : ''
      this.steps.push(step)
    }
    // They led to the other page, not to the next picture of their own.
    if (by) by.of.presses = by.of.presses.filter((p) => !by.presses.includes(p))
  }

  /** @param {Page} page @param {Standing} st @param {string} key @param {import('./config.mjs').ShotOptions} o */
  async take(page, st, key, o) {
    const { config, stage, assets, world } = this.run
    const dir = join(stage, 'screens', key)
    mkdirSync(dir, { recursive: true })
    await page.evaluate((sel) => {
      // Hidden, not removed: a framework that finds its own node gone falls over.
      for (const s of sel) for (const el of document.querySelectorAll(s)) /** @type {HTMLElement} */ (el).style.setProperty('display', 'none', 'important')
    }, config.strip ?? [])
    // Left empty by the browser until somebody scrolls there, and in a picture of the whole page nobody does.
    if (!o.fold) await page.evaluate(() => {
      for (const el of document.querySelectorAll('body *')) if (getComputedStyle(el).contentVisibility === 'auto') /** @type {HTMLElement} */ (el).style.setProperty('content-visibility', 'visible', 'important')
    })
    const view = page.viewportSize() ?? config.devices[st.device]
    const max = o.maxHeight ?? config.maxHeight ?? 7900
    const fold = !!o.fold
    try {
      const { missing } = fold ? { missing: 0 } : await growWindow(page, config.grow, max)
      if (!fold) await st.calm.quiet()
      const tall = fold ? view.height : await page.evaluate(() => Math.max(innerHeight, document.documentElement.scrollHeight))
      const height = Math.min(max, Math.max(view.height, tall))
      if (!fold) await page.evaluate(lowerBars, height)
      await page.screenshot({
        path: join(dir, 'shot.png'), animations: 'disabled',
        ...(fold ? {} : { fullPage: true, clip: { x: 0, y: 0, width: view.width, height } }),
      })
      // The audit scrolls, and so does taking a picture of an element: the frozen page has to stand as this picture does.
      await page.evaluate(() => {
        /** @type {any} */ (window).__atlasStood = [...document.querySelectorAll('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e, e.scrollLeft, e.scrollTop])
      })
      const spots = /** @type {Spot[]} */ (/** @type {unknown} */ (await page.evaluate(collectSpots, { fold, height })))
      const modal = await page.evaluate(() => /** @type {any} */ (window).__atlasModal)
      const size = { w: view.width, h: height }
      const inner = page.viewportSize()?.height ?? view.height
      const { varies, lines } = await this.varies(page, key, fold, size)
      const parts = await this.parts(page, fold, size)
      await page.evaluate(raiseBars)
      const checks = config.audit === false ? null : await audit(page).catch((e) => (st.notes.push(`not audited: ${said(e).split('\n')[0]}`), null))
      const url = new URL(page.url())
      await this.freeze(page, dir, view.width, fold, assets)
      const own = new URL(world.base).origin
      const home = url.origin === own
      // Next time the app may have another port, and the links of a kept screen would lead out of it.
      for (const s of spots) {
        const to = s.href && URL.canParse(s.href) ? new URL(s.href) : null
        if (to?.origin === own) s.href = to.pathname + to.search + to.hash
      }
      return {
        spots, varies, lines, parts, modal, checks, size, ...(inner === height ? {} : { window: inner }), clipped: tall > max || missing > 0,
        path: home ? url.pathname + url.search + (/^#!?\//.test(url.hash) ? url.hash : '') : url.href,
      }
    } finally {
      await page.evaluate(raiseBars).catch(() => {})
      const now = page.viewportSize()
      if (now && now.height !== view.height) await page.setViewportSize({ width: view.width, height: view.height }).catch(() => {})
    }
  }

  /** @param {Page} page @param {string} key @param {boolean} fold @param {{ w: number, h: number }} size */
  async varies(page, key, fold, size) {
    const { run } = this
    const { varies = [] } = run.config
    if (varies === false) return { varies: [], lines: [] }
    const rules = run.rules.get(this.locale) ?? varyingRules({ locale: this.locale, base: run.world.base })
    run.rules.set(this.locale, rules)
    const { marks, lines, bad, found } = await page.evaluate(collectVaries, { rules, selectors: varies, fold })
    for (const s of bad) if (!run.varied.has(s)) run.log(`! varies: the browser does not understand the selector ${s}, so it is left out`)
    for (const s of [...bad, ...found]) run.varied.add(s)
    const all = boxes(marks, size)
    if (all.length > MOST) run.log(`! ${key}: ${all.length} places differ in every capture, more than the ${MOST} an atlas keeps. Below y ${all[MOST].y} they count as changes. Name the whole table in \`varies\`, or lower maxHeight`)
    return { varies: all.slice(0, MOST), lines: whole(lines, size) }
  }

  /** @param {Page} page @param {boolean} fold @param {{ w: number, h: number }} size */
  async parts(page, fold, size) {
    const { run } = this
    const named = run.config.parts ?? {}
    if (named === false) return undefined
    const { parts, bad, found } = await page.evaluate(collectParts, { named, size, fold })
    for (const name of bad) if (!run.parted.has(name)) run.log(`! parts: the browser does not understand the selector ${named[name]}, so ${name} is left out`)
    for (const name of [...bad, ...found]) run.parted.add(name)
    return parts
  }

  /** @param {Page} page @param {string} dir @param {number} width @param {boolean} fold @param {Assets} assets */
  async freeze(page, dir, width, fold, assets) {
    let snap
    try {
      for (const el of await page.$$('canvas, iframe, video')) {
        const box = (await el.isVisible()) ? await el.boundingBox() : null
        if (!box || box.width < 2 || box.height < 2) continue
        const got = await this.picture(page, el)
        if (!got) continue
        const name = assets.keep(got.buf, 'png')
        await el.evaluate((/** @type {any} */ n, a) => n.setAttribute('data-atlas-pic', `${a.name} ${n.offsetWidth || a.w} ${n.offsetHeight || a.h} ${a.how}`), { name, w: box.width, h: box.height, how: got.how })
      }
      await page.evaluate(() => {
        const stood = /** @type {[Element, number, number][]} */ (/** @type {any} */ (window).__atlasStood)
        const then = new Set(stood.map(([e]) => e))
        for (const e of document.querySelectorAll('*')) if ((e.scrollTop || e.scrollLeft) && !then.has(e)) e.scrollTo({ left: 0, top: 0, behavior: 'instant' })
        for (const [e, left, top] of stood) e.scrollTo({ left, top, behavior: 'instant' })
      })
      snap = await page.evaluate(freeze, { fold })
    } finally {
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('[data-atlas-pic]')) el.removeAttribute('data-atlas-pic')
      }).catch(() => {})
    }
    const seen = { idle: new Set(snap.idle), facts: snap.facts }
    const sheets = []
    for (const s of snap.sheets) sheets.push({ file: `sheet-${await assets.sheet(page, s, seen)}`, media: settled(s.media, snap.facts) })
    const files = await Promise.all(snap.refs.map((u) => assets.fetch(page, u)))
    const filled = (/** @type {string} */ s) => s.replace(new RegExp(`${snap.mark}(\\d+)-`, 'g'), (_, i) => (files[i] ? `../../assets/${files[i]}` : 'data:,'))
    snap.markup = filled(snap.markup).replace(/data-atlas-src="([^"]+)"/g, 'src="../../assets/$1"')
    for (const n of [snap.html, snap.body]) n.style = filled(n.style)
    writeFileSync(join(dir, 'page.html'), standalone({ ...snap, width }, sheets))
  }

  /**
   * A frame is opened once more on its own, at its own size: on the page it may be scaled, cut by a
   * drawn phone or half under a bar.
   * @param {Page} page @param {import('playwright').ElementHandle} el
   */
  async picture(page, el) {
    const asSeen = () => el.screenshot({ timeout: 5000 }).then((buf) => ({ buf, how: 'seen' }), () => null)
    const at = await el.evaluate((/** @type {any} */ n) =>
      n.tagName === 'IFRAME' && /^http/.test(n.src) && !n.hasAttribute('srcdoc') ? { url: n.src, width: n.clientWidth, height: n.clientHeight } : null)
    // Inside, somebody may have clicked: then only the frame on the page shows it.
    const frame = at && (await el.contentFrame())
    if (!at || frame?.url() !== at.url) return asSeen()
    const own = await page.context().newPage()
    try {
      await own.setViewportSize({ width: Math.max(200, at.width), height: Math.max(200, at.height) })
      await own.goto(at.url)
      await own.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {})
      // A page that only lives in its frame leads somewhere else when opened alone.
      if (new URL(own.url()).pathname !== new URL(at.url).pathname) return await asSeen()
      return { buf: await own.screenshot(), how: 'own' }
    } catch {
      return await asSeen()
    } finally {
      await own.close().catch(() => {})
    }
  }

  /** What stood on every page when the journey broke off, for whoever repairs it. */
  async lastLook() {
    const dir = join(this.run.stage, 'failed')
    mkdirSync(dir, { recursive: true })
    for (const [i, c] of this.contexts.entries())
      for (const [k, p] of c.pages().entries())
        await p.screenshot({ path: join(dir, `${this.name}${i + k ? `-${i}${k}` : ''}.png`), timeout: 5000 }).catch(() => {})
  }

  async close() {
    for (const c of this.contexts) await c.close().catch(() => {})
  }
}

/**
 * The button on the picture that led away from it: the last thing pressed, or what brought that up,
 * as a menu does with its entries. Anything else in between, and nobody knows.
 * @param {Press[]} presses @param {string} where the picture's address @param {string} [here] the address
 *   now: a field filled in there, on another page than the picture's, led nowhere
 */
export function doorOf(presses, where, here) {
  for (const p of [...presses].reverse()) {
    if (p.field && p.where === here && here !== where) continue
    if (p.where !== where) return null
    if (p.spot || !p.late) return p.spot
  }
  return null
}

/** Runs in the page. The part of the address that names a screen, as presses.mjs says it. */
const where = () => location.pathname + (/^#!?\//.test(location.hash) ? location.hash.split('?')[0] : '')

/**
 * An answer the config makes up: a value sent as JSON, `{ status, body, contentType, headers }`, or
 * a function that gets Playwright's route.
 * @param {import('playwright').BrowserContext} ctx @param {string} glob @param {any} answer
 */
function stub(ctx, glob, answer) {
  if (typeof answer === 'function') return ctx.route(glob, answer)
  const whole = answer && typeof answer === 'object' && 'status' in answer && Object.keys(answer).every((k) => ['status', 'body', 'contentType', 'headers'].includes(k))
  const { status = 200, body, contentType = 'application/json', headers } = whole ? answer : { body: answer }
  return ctx.route(glob, (r) => r.fulfill({
    status, contentType, headers,
    body: body === undefined ? '' : typeof body === 'string' && !contentType.includes('json') ? body : JSON.stringify(body),
  }))
}

/**
 * The run's screens and the ones that stay → one atlas.
 * @param {Config} config
 * @param {{ run: Run, before: import('../format.mjs').Atlas | null, units: Unit[], out: string, stage: string,
 *   base: string, root: string, signal?: AbortSignal, log: (line: string) => void }} o
 */
async function assemble(config, { run, before, units, out, stage, base, root, signal, log }) {
  const jobs = [...(config.journeys ?? []), ...(config.screens ?? [])]
  const devices = Object.keys(config.devices)
  const full = units.length === every(config).length
  const ran = new Set(units.map((u) => `${u.job.id}--${u.device}`))
  // A journey that went through everywhere no longer passes the screens it did not take.
  const through = new Set(jobs.filter((j) => (j.on ?? devices).every((d) => run.done.has(`${j.id}--${d}`))).map((j) => j.id))
  // One that broke off says nothing about the screens it did not reach, also in a full run.
  const broke = new Set(run.failed.map((f) => `${f.journey}--${f.device}`))
  const stays = (/** @type {Screen} */ s) => {
    if (!full) return !(s.journey && through.has(s.journey))
    const job = jobs.find((j) => j.id === (s.journey ?? s.screen))
    const on = job ? (job.on ?? devices) : []
    // A picture on a device the journey is not run for: a second person's.
    return (on.includes(s.device) ? [s.device] : on).some((d) => broke.has(`${job?.id}--${d}`))
  }
  const taken = new Set([...run.screens.keys()].map(folder))
  const kept = (before?.screens ?? []).filter((s) => !taken.has(folder(s.id)) && stays(s))
  if (full && kept.length) log(`  ${kept.length} screens of journeys that broke off are still from the earlier capture`)

  // Taken by the way: the screen still belongs to the journey that comes first, which did not run now.
  if (!full) for (const s of run.screens.values()) {
    const was = before?.screens.find((b) => b.id === s.id)
    const owner = was && jobs.findIndex((j) => j.id === (was.journey ?? was.screen))
    if (!was || owner === undefined || owner < 0 || ran.has(`${was.journey ?? was.screen}--${was.device}`)) continue
    if (owner < jobs.findIndex((j) => j.id === (s.journey ?? s.screen))) Object.assign(s, { journey: was.journey, n: was.n, area: was.area, group: was.group, title: was.title })
  }

  const names = run.assets.write()
  for (const id of run.screens.keys()) {
    const file = join(stage, 'screens', id, 'page.html')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/(?<=assets\/)sheet-([0-9a-f]{16})/g, (_, k) => names.get(k) ?? ''))
  }

  const areas = config.areas.map((a) => ({ id: a.id, name: a.name, blurb: a.blurb ?? '' }))
  const actors = Object.fromEntries(Object.entries(config.actors ?? {}).map(([id, a]) => [id, typeof a === 'string' ? a : a.label]))
  const shapes = Object.fromEntries(Object.entries(config.devices).map(([id, d]) => [id, { label: d.label ?? id, width: d.width, height: d.height, touch: !!d.touch }]))
  for (const s of kept) {
    // The config may have dropped what a screen that stays still names.
    const area = before?.areas.find((a) => a.id === s.area)
    if (area && !areas.some((a) => a.id === area.id)) areas.push(area)
    if (s.actor && before) actors[s.actor] ??= before.actors[s.actor]
    if (before) shapes[s.device] ??= before.devices[s.device]
  }
  const rank = (/** @type {string[]} */ list, /** @type {string | null} */ id) => {
    const i = list.indexOf(id ?? '')
    return i < 0 ? list.length : i
  }
  const [areaIds, jobIds, deviceIds] = [areas.map((a) => a.id), jobs.map((j) => j.id), Object.keys(shapes)]
  const screens = [...run.screens.values(), ...kept].sort((a, b) =>
    rank(areaIds, a.area) - rank(areaIds, b.area) || rank(jobIds, a.journey ?? a.screen) - rank(jobIds, b.journey ?? b.screen) ||
    rank(deviceIds, a.device) - rank(deviceIds, b.device) || a.n - b.n)
  const has = new Set(screens.map((s) => s.id))

  const spots = new Map(run.spots)
  for (const s of kept) {
    try {
      spots.set(s.id, JSON.parse(readFileSync(join(out, s.spots), 'utf8')))
    } catch {
      // Measured on its frozen page instead.
    }
  }
  const old = !before ? [] : earlierSteps(out, before).filter((s) => {
    const unit = `${s.journey}--${s.device}`
    return full ? broke.has(unit) : !run.done.has(unit)
  })
  const byId = new Map(screens.map((s) => [s.id, s]))
  const there = (/** @type {Step} */ s) =>
    (s.where === undefined || alike(s.where, byId.get(s.from)?.path ?? '') ? s : { ...s, label: null, kind: null, rect: null })
  /** @type {Map<string, Step>} */
  const steps = new Map()
  for (const s of [...old, ...run.steps].map((s) => anchor(there(s), spots.get(s.from)))) {
    if (!has.has(s.from) || !has.has(s.to)) {
      if (run.steps.some((r) => r.from === s.from && r.to === s.to)) log(`! ${s.journey}: a step ${s.from} → ${s.to}, but ${has.has(s.from) ? s.to : s.from} is not in the atlas`)
      continue
    }
    const k = `${s.journey} ${s.device} ${s.from} ${s.to} ${s.rect ? Object.values(s.rect) : ''}`
    steps.set(k, s)
  }
  // In the order of the screens, not of who was done first: the same run gives the same atlas.
  const place = new Map(screens.map((s, i) => [s.id, i]))
  const at = (/** @type {string} */ id) => place.get(id) ?? 0
  const walked = [...steps.values()].sort((a, b) => at(a.from) - at(b.from) || at(a.to) - at(b.to) || rank(jobIds, a.journey) - rank(jobIds, b.journey))
  writeFileSync(join(stage, 'steps.json'), JSON.stringify(walked, null, 1))

  const whole = (/** @type {string} */ id, /** @type {string} */ device) => (has.has(id) || !device || id.endsWith(`--${device}`) ? id : `${id}--${device}`)
  const missing = (/** @type {string} */ what, /** @type {string[]} */ ids) => {
    const gone = ids.filter((id) => !has.has(id))
    if (gone.length) log(`! ${what}: ${gone.join(', ')} not in the atlas, left out`)
    return ids.filter((id) => has.has(id))
  }
  const stories = config.stories?.map((s) => ({ who: '', goal: '', draft: false, ...s })) ?? before?.stories ?? []
  const findings = config.findings?.map((f) => ({ severity: 'minor', status: 'open', detail: '', ...f })) ?? before?.findings ?? []
  const done = await finish(out, {
    product: config.product, locale: config.locale ?? 'en-US', capturedAt: new Date().toISOString(), ...stamp(root),
    devices: shapes, areas, actors, screens,
    stories: stories.map((s) => ({ ...s, steps: missing(`story ${s.id}`, s.steps.map((/** @type {string} */ id) => whole(id, s.device))) })),
    findings: findings.map((f) => ({
      ...f, screens: missing(`finding ${f.id}`, f.screens.flatMap((/** @type {string} */ id) => {
        const all = has.has(id) ? [id] : screens.filter((s) => s.screen === id).map((s) => s.id)
        return all.length ? all : [id]
      })),
    })),
    failed: [...(full ? [] : (before?.failed ?? []).filter((f) => !ran.has(`${f.journey}--${f.device}`))), ...run.failed],
  }, {
    steps: walked, origins: [new URL(base).origin, ...(config.origins ?? [])], spots, stage, signal,
    thumbs: new Set([...run.screens.keys(), ...kept.filter((s) => !existsSync(join(out, s.thumb))).map((s) => s.id)]),
  })
  tidy(out, done, { before, full, ran, failed: run.failed, log })
  for (const line of gaps(done, walked, config.maxHeight ?? 7900)) log(line)
  for (const [id, what] of run.refused) if (run.screens.has(id)) log(`! ${id}: the page answered ${what}. Is the address right? A page that is meant to be one goes into expectedFailures`)
  return done
}

/**
 * What a run that went through still lost, for whoever writes the config.
 * @param {import('../format.mjs').Atlas} atlas @param {Step[]} steps @param {number} maxHeight
 */
export function gaps(atlas, steps, maxHeight) {
  const edges = new Map(atlas.edges.map((e) => [`${e.from} ${e.to}`, e]))
  const lines = steps.filter((s) => s.pressed !== undefined && !edges.get(`${s.from} ${s.to}`)?.via).map((s) =>
    `! ${s.journey}: no button for ${s.from} → ${s.to}. ${s.pressed ? `Pressed last, and not on the first picture: ${s.pressed}` : 'Nothing was pressed in between; a field that is filled in does not count'}`)
  for (const story of atlas.stories)
    story.steps.slice(1).forEach((to, i) => {
      if (!edges.has(`${story.steps[i]} ${to}`)) lines.push(`! story ${story.id}: nothing leads from ${story.steps[i]} to ${to}`)
    })
  const cut = atlas.screens.filter((s) => s.clipped).map((s) => s.id)
  if (cut.length) lines.push(`! longer than maxHeight (${maxHeight}) and cut off: ${cut.join(', ')}`)
  return lines
}

/** @param {string} out @param {import('../format.mjs').Atlas} before @returns {Step[]} */
function earlierSteps(out, before) {
  try {
    return JSON.parse(readFileSync(join(out, 'steps.json'), 'utf8'))
  } catch {
    // Without the file a step belongs to the journey that took the picture it leads to.
    const by = new Map(before.screens.map((s) => [s.id, s]))
    return before.edges.filter((e) => e.step).map((e) => ({
      journey: by.get(e.to)?.journey ?? '', device: by.get(e.to)?.device ?? '', from: e.from, to: e.to,
      label: e.via === 'click' ? e.label : null, kind: null, rect: e.via === 'click' ? e.rect : null,
    }))
  }
}

/**
 * A step's box as the picture it starts from has it now: that picture may be from another journey,
 * or newer than the step.
 * @param {Step} step @param {Spot[]} [spots] @returns {Step}
 */
export function anchor(step, spots = []) {
  const { rect: r, label, kind } = step
  if (label === null) return step
  if (r && spots.some((p) => p.x === r.x && p.y === r.y && p.w === r.w && p.h === r.h && p.label === label)) return step
  const same = spots.filter((p) => p.label === label && (!kind || p.kind === kind))
  const far = (/** @type {Spot} */ p) => (r ? Math.abs(p.x - r.x) + Math.abs(p.y - r.y) : 0)
  const p = same.length === 1 || r ? same.sort((a, b) => far(a) - far(b))[0] : undefined
  return p ? { ...step, kind: p.kind, rect: { x: p.x, y: p.y, w: p.w, h: p.h } } : { ...step, rect: null }
}

/** @param {string} root @returns {{ commit: string | null, branch: string | null }} */
function stamp(root) {
  const git = (/** @type {string[]} */ ...a) => {
    try {
      return execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
    } catch {
      return null
    }
  }
  return { commit: git('rev-parse', '--short', 'HEAD'), branch: git('branch', '--show-current') }
}

/**
 * Files the new atlas no longer names. Only what a capture wrote: the folder may be anybody's.
 * @param {string} out @param {import('../format.mjs').Atlas} atlas
 * @param {{ before: import('../format.mjs').Atlas | null, full: boolean, ran: Set<string>,
 *   failed: import('../format.mjs').Atlas['failed'], log: (line: string) => void }} o
 */
function tidy(out, atlas, { before, full, ran, failed, log }) {
  const rm = (/** @type {string} */ path) => rmSync(join(out, path), { recursive: true, force: true, maxRetries: 5 })
  const has = new Set(atlas.screens.map((s) => s.id))
  const folders = new Set(readdirSync(join(out, 'screens')))
  const now = new Map([...has].map((id) => [folder(id), id]))
  for (const s of before?.screens ?? []) {
    if (has.has(s.id) || !goodId(s.id)) continue
    // The same id in other letters: where the disk makes one folder of both, it is the new one's.
    const twin = now.get(folder(s.id))
    if (!twin || folders.has(twin)) rm(join('screens', s.id))
  }
  // It compares a capture that is no longer there.
  if (existsSync(join(out, 'diff.json'))) {
    rm('diff.json')
    rm('commits')
    log('  diff.json was about the earlier capture and is gone; npx atlas compare makes a new one')
  }
  const broke = new Set(failed.map((f) => `${f.journey}--${f.device}`))
  const looks = join(out, 'failed')
  if (existsSync(looks))
    for (const f of readdirSync(looks)) {
      const unit = f.replace(/(-\d+)?\.png$/, '')
      if ((full || ran.has(unit)) && !broke.has(unit)) rm(join('failed', f))
    }
  if (!full) return
  const named = new Set()
  const read = (/** @type {string} */ file) => {
    for (const [name] of readFileSync(join(out, file), 'utf8').matchAll(/[0-9a-f]{16}\.\w+/g)) {
      if (named.has(name)) continue
      named.add(name)
      if (name.endsWith('.css') && existsSync(join(out, 'assets', name))) read(join('assets', name))
    }
  }
  for (const s of atlas.screens) if (s.page) read(s.page)
  if (existsSync(join(out, 'assets')))
    for (const f of readdirSync(join(out, 'assets'))) if (/^[0-9a-f]{16}\.\w+$/.test(f) && !named.has(f)) rm(join('assets', f))
}
