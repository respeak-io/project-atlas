/**
 * What keeps an unchanged app from giving the same pictures twice: captures it a second time beside
 * the atlas, compares, and names the elements that still differ, for `varies` in the config or for
 * fixed test data. Neither the atlas nor the config is touched.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { launch } from './browser.mjs'
import { compare } from './compare.mjs'
import { differ } from './differ.mjs'
import { capture } from './engine/capture.mjs'
import { alive } from './engine/ports.mjs'
import { readAtlas } from './finish.mjs'
import { Problem } from './problem.mjs'
import { serve } from './serve.mjs'
import { total } from './verdict.mjs'

const ASIDE = '.steady-'
/** Places looked at on one screen, the largest first. */
const MOST = 40

/**
 * @typedef {import('./format.mjs').Rect} Rect
 * @typedef {import('./format.mjs').Screen} Screen
 * @typedef {{ selector: string, matches: number, text: string, holds: number[] }} Named
 *   `matches`: how many elements of that page it finds. `holds`: other places whose elements are inside this one
 * @typedef {{ selector: string, matches: number, screens: string[], was: string, now: string }} Culprit
 * @typedef {{ id: string, changed: number, taller: number, by: string[] }} Restless
 *   `taller`: how much the page has grown, in pixels. `by`: the selectors of what differs on it
 */

/**
 * @param {import('./engine/config.mjs').Config} config
 * @param {{ out: string, only?: string[], workers?: number, root: string, signal?: AbortSignal, log?: (line: string) => void }} o
 *   `root`: the config's folder
 */
export async function steady(config, { out, only = [], workers, root, signal, log = console.log }) {
  const atlas = readAtlas(out)
  const newer = changedSince(atlas, root)
  if (newer.length) throw new Problem(`The app has changed since this atlas was captured, so the two would differ for good reason:\n${newer.slice(0, 5).map((f) => `  ${f}`).join('\n')}${newer.length > 5 ? `\n  and ${newer.length - 5} more` : ''}\nCapture it again first: npx atlas capture`)
  log(`Capturing a second time. This takes for granted that the app is still the one of ${atlas.capturedAt}${atlas.commit ? `, commit ${atlas.commit}` : ''}.`)

  for (const f of readdirSync(out)) if (f.startsWith(ASIDE) && !alive(Number(f.slice(ASIDE.length)))) clear(join(out, f))
  const aside = join(out, ASIDE + process.pid)
  try {
    const second = await capture({ ...config, audit: false, stories: [], findings: [] }, {
      out: aside, only, known: atlas, workers, root, signal,
      // Lost buttons and long pages were said when the atlas was made.
      log: (line) => (/^! (?!varies)/.test(line) ? undefined : log(line)),
    })
    const { screens, unknown = [] } = await compare(out, aside)
    const now = new Map(second.atlas.screens.map((s) => [s.id, s]))
    const checked = screens.filter((s) => now.has(s.id))
    // A part that differs on many screens changes none of them, but here every difference counts.
    const pairs = checked.filter((s) => s.state === 'changed' || s.parts?.length).map((s) => ({
      now: /** @type {Screen} */ (now.get(s.id)), was: /** @type {Screen} */ (atlas.screens.find((x) => x.id === s.id)),
    }))
    const { culprits, restless } = await blame(pairs, { was: out, now: aside }, atlas)
    // Too little to count as a change, and yet something is not the same every time.
    const faint = checked.filter((s) => s.state === 'same' && s.changed > 0 && !s.parts?.length).map((s) => s.id)
    return { checked: checked.length, faint, added: checked.filter((s) => s.state === 'new').map((s) => s.id), culprits, restless, unknown: unknown.filter((id) => now.has(id)), failed: second.failed }
  } finally {
    clear(aside)
  }
}

const clear = (/** @type {string} */ dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5 })

/**
 * Files of the product written after the capture that are not as in its commit. What was already
 * changed when it was captured cannot be told, nor a file that is gone.
 * @param {import('./format.mjs').Atlas} atlas @param {string} root the config's folder: that may change
 */
export function changedSince({ commit, capturedAt }, root) {
  if (!commit) return []
  const git = (/** @type {string[]} */ ...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e8 })
  try {
    const [top, own] = [git('rev-parse', '--show-toplevel').trim(), root].map((d) => realpathSync.native(d))
    // Its folder is the whole repository: the config itself would count as the app.
    if (own === top) return []
    const files = [git('diff', '--name-only', '--no-renames', '-z', commit), git('ls-files', '--others', '--exclude-standard', '--full-name', '-z', ':/')].join('').split('\0').filter(Boolean)
    return files.filter((f) => {
      const file = join(top, f)
      const way = relative(own, file)
      return (way.startsWith('..') || isAbsolute(way)) && !f.endsWith('.md') && existsSync(file) && statSync(file).mtimeMs > Date.parse(capturedAt)
    })
  } catch {
    // No git, or a commit this clone does not have.
    return []
  }
}

/**
 * @param {{ was: Screen, now: Screen }[]} pairs
 * @param {{ was: string, now: string }} dirs @param {import('./format.mjs').Atlas} atlas
 */
async function blame(pairs, dirs, atlas) {
  /** @type {Map<string, Culprit>} */
  const culprits = new Map()
  /** @type {Restless[]} */
  const restless = []
  if (!pairs.length) return { culprits: [], restless }
  const browser = await launch({ handleSIGINT: true })
  const files = await serve({ '/was/': dirs.was, '/now/': dirs.now })
  try {
    const queue = [...pairs]
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
      const page = await browser.newPage()
      for (let pair = queue.shift(); pair; pair = queue.shift()) {
        const { was, now } = pair
        await page.goto(`${files.url}/none`).catch(() => {})
        const sources = [was, now].map((s, i) => ({ url: `/${i ? 'now' : 'was'}/${s.shot}`, width: s.size.w, varies: s.varies, parts: s.parts }))
        const got = /** @type {import('./verdict.mjs').Found & { places: Rect[] }} */ (await page.evaluate(`(${differ})(${JSON.stringify(sources)}, true)`))
        // After a page that grew, everything below only moved. What is highest up says the most.
        const places = got.places.sort(was.size.h === now.size.h ? (a, b) => b.w * b.h - a.w * a.h : (a, b) => a.y - b.y).slice(0, was.size.h === now.size.h ? MOST : 3)
        const here = await look(browser, `${files.url}/now/`, now, places, atlas)
        const then = await look(browser, `${files.url}/was/`, was, places, atlas, here.map((el) => el?.selector ?? null))
        const other = here.map((el, i) => !!el && el.text !== (then[i]?.text ?? ''))
        // Beside a text that differs, what kept its own has only moved. And the smallest element will do.
        const named = here.flatMap((el, i) => (el && (other[i] || !other.includes(true)) && !el.holds.some((k) => other[k] === other[i]) ? [{ ...el, was: then[i]?.text ?? '' }] : []))
        restless.push({ id: now.id, changed: total(got) || 0.01, taller: now.size.h - was.size.h, by: [...new Set(named.map((el) => el.selector))] })
        for (const { selector, matches, text, was: old } of named) {
          const known = culprits.get(selector)
          if (!known) culprits.set(selector, { selector, matches, screens: [now.id], ...excerpt(old, text) })
          else {
            if (!known.screens.includes(now.id)) known.screens.push(now.id)
            known.matches = Math.max(known.matches, matches)
          }
        }
      }
      await page.close()
    }))
  } finally {
    await browser.close()
    await files.close()
  }
  const order = new Map(atlas.screens.map((s, i) => [s.id, i]))
  const at = (/** @type {string} */ id) => order.get(id) ?? 0
  for (const c of culprits.values()) c.screens.sort((a, b) => at(a) - at(b))
  return {
    culprits: [...culprits.values()].sort((a, b) => b.screens.length - a.screens.length || at(a.screens[0]) - at(b.screens[0]) || a.selector.localeCompare(b.selector)),
    restless: restless.sort((a, b) => at(a.id) - at(b.id)),
  }
}

/** Two texts, short, from a little before the first letter that differs. @param {string} was @param {string} now */
export function excerpt(was, now) {
  let from = 0
  while (from < was.length && was[from] === now[from]) from++
  from = was === now || from < 25 ? 0 : from - 20
  const cut = (/** @type {string} */ s) => `${from ? '…' : ''}${s.slice(from, from + 50)}${s.length > from + 50 ? '…' : ''}`
  return { was: cut(was), now: cut(now) }
}

/**
 * @param {import('playwright').Browser} browser @param {string} base @param {Screen} s @param {Rect[]} places
 * @param {import('./format.mjs').Atlas} atlas @param {(string | null)[]} [known] @returns {Promise<(Named | null)[]>}
 */
async function look(browser, base, s, places, atlas, known) {
  if (!s.page) return places.map(() => null)
  const page = await browser.newPage({ viewport: { width: s.size.w, height: Math.min(s.size.h, atlas.devices[s.device].height) }, colorScheme: s.theme, reducedMotion: 'reduce' })
  try {
    await page.goto(base + s.page)
    // The window had grown for a panel that scrolls inside the page.
    if ((await page.evaluate(() => document.documentElement.scrollHeight)) < s.size.h - 4) await page.setViewportSize({ width: s.size.w, height: s.size.h })
    return await page.evaluate(nameThem, { places, known })
  } finally {
    await page.close()
  }
}

/**
 * Runs in a frozen page: for each place the smallest element around it, by a selector that is short
 * and still finds it tomorrow. With `known`, the selectors found on the other capture's page, the
 * nearest element each of them finds here. Self-contained, Playwright sends its source.
 * @param {{ places: Rect[], known?: (string | null)[] }} o @returns {(Named | null)[]}
 */
export function nameThem({ places, known }) {
  for (const el of document.querySelectorAll('[data-atlas-scroll]')) {
    const [y, x] = (el.getAttribute('data-atlas-scroll') ?? '0,0').split(',').map(Number)
    el.scrollTo(x, y)
  }
  // A picture of the window alone is measured from where the page was scrolled to.
  const fold = document.documentElement.hasAttribute('data-atlas-scroll')
  const [dx, dy] = fold ? [0, 0] : [scrollX, scrollY]
  const all = [...document.body.querySelectorAll('*')].filter((el) => !el.closest('svg svg, svg > *') && el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }))
    .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 1 && r.height > 1)

  const count = (/** @type {string} */ s) => document.querySelectorAll(s).length
  // Made by a build, by a framework at run time, or saying how the element looks or stands right now.
  const loose = (/** @type {string} */ name) =>
    !/^[A-Za-z_][\w-]*$/.test(name) || /^(css|sc|svelte|jsx|astro|ember|radix|headlessui|react|mui|v)-/i.test(name) || /^data-v-/.test(name) || /\d{3,}/.test(name) ||
    /[-_](?=[A-Za-z]*\d)[A-Za-z0-9]{4,}$/.test(name) || /__[A-Za-z0-9]{5,}$/.test(name) || /^(is|has|js)-|^(active|open|selected|current|visible|hidden|loading|focus|disabled)$/.test(name)
  const looks = (/** @type {string} */ name) =>
    /^-?(m|p|w|h|z|gap|top|left|right|bottom|inset|text|bg|font|flex|grid|col|row|items|justify|self|rounded|border|shadow|space|min|max|leading|tracking|opacity|overflow|size)([trblxyse]|-[xy])?-/.test(name) ||
    /^(flex|grid|block|inline|absolute|relative|fixed|sticky|truncate|uppercase|italic|underline|container|contents)$/.test(name)
  const names = (/** @type {Element} */ el) => {
    const tag = el.tagName.toLowerCase()
    const out = ['data-testid', 'data-test', 'data-cy'].filter((a) => el.getAttribute(a)).map((a) => `[${a}=${JSON.stringify(el.getAttribute(a))}]`)
    if (el.id && !loose(el.id)) out.push(`#${el.id}`)
    for (const c of el.classList) if (!loose(c) && !looks(c)) out.push(`.${c}`)
    if (el.getAttribute('name') && /^[\w-]+$/.test(el.getAttribute('name') ?? '')) out.push(`${tag}[name=${el.getAttribute('name')}]`)
    return out
  }
  const select = (/** @type {Element} */ el) => {
    const own = names(el)
    const found = own.map((s) => ({ s, n: count(s) }))
    const around = []
    for (let a = el.parentElement, up = 0; a && a !== document.body && around.length < 12 && up < 8; a = a.parentElement, up++) around.push(...names(a))
    // A column of a table is as good as a name, within the table.
    const tag = el.tagName.toLowerCase() + (/^T[DH]$/.test(el.tagName) ? `:nth-child(${[.../** @type {Element} */ (el.parentElement).children].indexOf(el) + 1})` : '')
    // Only for what has no name of its own, or one that finds much more.
    if (!found.some(({ n }) => n === 1))
      for (const a of around) for (const s of own.length ? own : [tag]) found.push({ s: `${a} ${s}`, n: count(`${a} ${s}`) })
    if (!found.length) found.push({ s: tag, n: count(tag) })
    // One word more has to be worth it.
    const cost = (/** @type {{ s: string, n: number }} */ f) => Math.log2(f.n) + f.s.length / 40 + (f.s.includes(' ') ? 0.8 : 0)
    return found.sort((x, y) => cost(x) - cost(y))[0]
  }
  const say = (/** @type {any} */ el) => (el.value || el.innerText || el.getAttribute('alt') || '').trim().replace(/\s+/g, ' ').slice(0, 1000)
  const far = (/** @type {DOMRect} */ r, /** @type {Rect} */ p) => Math.abs(r.x + r.width / 2 + dx - p.x - p.w / 2) + Math.abs(r.y + r.height / 2 + dy - p.y - p.h / 2)
  const found = places.map((p, i) => {
    if (known) {
      const near = known[i] ? all.filter(({ el }) => el.matches(known[i] ?? '')).sort((a, b) => far(a.r, p) - far(b.r, p))[0] : null
      return near?.el ?? null
    }
    const [x, y] = [p.x - dx, p.y - dy]
    const part = (/** @type {DOMRect} */ r) =>
      Math.max(0, Math.min(r.right, x + p.w) - Math.max(r.left, x)) * Math.max(0, Math.min(r.bottom, y + p.h) - Math.max(r.top, y)) / (p.w * p.h)
    const around = all.filter(({ r }) => part(r) >= 0.8)
    return around.reduce((/** @type {typeof around[0] | null} */ a, b) => (a && a.r.width * a.r.height < b.r.width * b.r.height ? a : b), null)?.el ?? null
  })
  return found.map((el, i) => {
    if (!el) return null
    const { s, n } = known ? { s: known[i] ?? '', n: 0 } : select(el)
    return { selector: s, matches: n, text: say(el), holds: found.flatMap((o, k) => (o && o !== el && el.contains(o) ? [k] : [])) }
  })
}
