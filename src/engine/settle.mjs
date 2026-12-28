/** When a page is ready for its picture: nothing loading, nothing moving. */

const CALM = 300
/** What one picture may cost in waiting, all its waits together. */
const LONGEST = 8000
const PATIENCE = 3000

/**
 * @typedef {{ renew: () => void, loaded: () => Promise<void>, quiet: () => Promise<string[]> }} Calm
 *   `renew`: the next picture, with all its time ahead. `quiet` waits and answers with notes: what
 *   still loads, or what never lets the page rest.
 */

/**
 * Quiet means no request for 300 ms. An app with a live connection or a poll never gets to
 * Playwright's `networkidle`, so some requests do not count: event streams, the same request for
 * the fourth time during one picture, and one that is known to stay open.
 * @param {import('playwright').Page} page
 * @param {{ ignore?: (url: URL) => boolean, hanging?: Set<string> }} [o]
 *   `hanging`: what outlasted an earlier picture, shared by all pages of a run
 * @returns {Calm}
 */
export function trackRequests(page, { ignore = () => false, hanging = new Set() } = {}) {
  /** @type {Map<import('playwright').Request, { key: string, path: string, since: number }>} */
  const open = new Map()
  /** @type {Map<string, number>} */
  const again = new Map()
  let left = LONGEST
  let last = { at: Date.now(), path: '' }
  let leaving = false
  const over = (/** @type {import('playwright').Request} */ r) => {
    const o = open.get(r)
    if (!o) return
    open.delete(r)
    last = { at: Date.now(), path: o.path }
    if (last.at - o.since < LONGEST) hanging.delete(o.key)
  }
  page.on('request', (r) => {
    if (r.resourceType() === 'eventsource') return
    const url = new URL(r.url())
    if (r.isNavigationRequest()) leaving = true
    else {
      const same = `${r.method()} ${r.url()} ${r.postData() ?? ''}`
      again.set(same, (again.get(same) ?? 0) + 1)
      if (ignore(url) || /** @type {number} */ (again.get(same)) > 3) return
    }
    last = { at: Date.now(), path: url.pathname }
    open.set(r, { key: `${r.method()} ${url.pathname}`, path: url.pathname, since: last.at })
  })
  page.on('requestfinished', over)
  page.on('requestfailed', over)
  page.on('response', (r) => {
    if (r.headers()['content-type']?.startsWith('text/event-stream')) over(r.request())
  })
  // A page that is left may never finish what it was loading. A change of address alone (pushState)
  // comes here too, and leaves nothing.
  page.on('framenavigated', (f) => {
    if (f !== page.mainFrame() || !leaving) return
    leaving = false
    for (const r of open.keys()) if (!r.isNavigationRequest()) open.delete(r)
  })
  const spend = async (/** @type {() => Promise<unknown>} */ wait) => {
    const from = Date.now()
    await wait()
    left -= Date.now() - from
  }
  const loading = () => [...new Set([...open.values()].map((o) => `still loading: ${o.path}`))]
  return {
    renew: () => {
      left = LONGEST
      again.clear()
    },
    loaded: () => spend(() => page.waitForLoadState('load', { timeout: Math.max(1, left) }).catch(() => {})),
    quiet: async () => {
      for (;;) {
        const waits = [...open.values()].filter((o) => !hanging.has(o.key) || Date.now() - o.since < PATIENCE)
        if (!waits.length && Date.now() - last.at >= CALM) return loading()
        if (left <= 0) {
          for (const o of waits) if (Date.now() - o.since >= LONGEST * 0.8) hanging.add(o.key)
          return open.size ? loading() : [`never quiet: ${last.path}`]
        }
        await spend(() => page.waitForTimeout(50))
      }
    },
  }
}

/**
 * @param {import('playwright').Page} page
 * @param {Calm} calm
 * @param {{ scroll: boolean, wait: number, ready?: (page: import('playwright').Page) => unknown }} o
 * @returns {Promise<string[]>} what never came to rest
 */
export async function settle(page, calm, { scroll, wait, ready }) {
  calm.renew()
  for (let i = 0; ; i++) {
    try {
      await calm.loaded()
      await calm.quiet()
      await page.evaluate(still, scroll)
      await calm.quiet()
      await ready?.(page)
      await page.evaluate(moved)
      await page.waitForTimeout(wait)
      return await calm.quiet()
    } catch (e) {
      // The page moved on while it was asked; the new one has to settle too.
      if (i >= 4 || !/context was destroyed|Execution context|navigat/i.test(String(e))) throw e
    }
  }
}

/** Runs in the page: fonts, lazy pictures, what appears on scroll. */
async function still(/** @type {boolean} */ scroll) {
  await document.fonts.ready
  if (scroll) {
    for (let y = 0; y < document.documentElement.scrollHeight && y < 16000; y += innerHeight * 0.8) {
      scrollTo({ left: 0, top: y, behavior: 'instant' })
      await new Promise((r) => setTimeout(r, 30))
    }
    // A click has scrolled to its button, and a header that sticks would lie across the middle of the picture.
    scrollTo({ left: 0, top: 0, behavior: 'instant' })
  }
  const pics = [...document.images].filter((i) => !i.complete && i.checkVisibility?.())
  await Promise.race([
    Promise.all(pics.map((i) => new Promise((r) => ['load', 'error'].forEach((t) => i.addEventListener(t, r, { once: true }))))),
    new Promise((r) => setTimeout(r, 2500)),
  ])
  // Loaded is not drawn: with `decoding=async` a large picture may still be missing from the screenshot.
  const seen = [...document.images].filter((i) => i.complete && i.naturalWidth && i.checkVisibility?.())
  for (const i of seen) i.decoding = 'sync'
  await Promise.race([Promise.all(seen.map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 2500))])
}

/** Runs in every page before its own scripts: a page that glides to a place is caught halfway. Styles are asked not to by `reducedMotion`. */
export function scrollAtOnce() {
  for (const [on, names] of /** @type {[any, string[]][]} */ ([[Element.prototype, ['scrollIntoView', 'scrollTo', 'scrollBy', 'scroll']], [window, ['scrollTo', 'scrollBy', 'scroll']]])) {
    for (const name of names) {
      const own = on[name]
      on[name] = /** @this {any} @param {any[]} args */ function (...args) {
        const [o] = args
        // By name: those of a DOMRect are not its own, and a copy would leave them out.
        return own.apply(this, o && typeof o === 'object' && o.behavior !== 'instant' ? [{ left: o.left, top: o.top, block: o.block, inline: o.inline, container: o.container, behavior: 'instant' }] : args)
      }
    }
  }
}

/** Runs in the page: a sheet still sliding in would be captured halfway; endless ones never finish. */
async function moved() {
  const finite = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity)
  await Promise.race([
    Promise.all(finite.map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 2000)),
  ])
}

/**
 * An app shell scrolls a panel of its own: the window grows until that panel shows everything. A
 * page that scrolls as a whole needs none, and a hero as tall as the window would grow along.
 * @param {import('playwright').Page} page
 * @param {string | boolean | undefined} grow a selector for the panels; true: whatever scrolls;
 *   undefined: panels at least half as tall as the window
 * @param {number} max
 * @returns {Promise<{ missing: number }>} pixels that did not fit
 */
export async function growWindow(page, grow, max) {
  const view = /** @type {{ width: number, height: number }} */ (page.viewportSize())
  if (grow === false) return { missing: 0 }
  const more = await page.evaluate((how) => {
    const doc = document.documentElement
    let need = 0
    for (const el of document.querySelectorAll(typeof how === 'string' ? how : 'body, body *')) {
      const over = el.scrollHeight - el.clientHeight
      if (over <= need || el === document.scrollingElement) continue
      if (typeof how !== 'string') {
        if (el === document.body || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue
        if (how !== true && el.clientHeight < innerHeight / 2) continue
      }
      need = over
    }
    const page = doc.scrollHeight - innerHeight
    return need || how === true ? Math.max(need, page) : 0
  }, grow)
  if (more <= 4) return { missing: 0 }
  const height = Math.min(max, view.height + more)
  await page.setViewportSize({ width: view.width, height })
  await page.waitForTimeout(250)
  return { missing: view.height + more - height }
}

/**
 * Runs in the page: a bar fixed to the window's lower edge would lie across the middle of a picture
 * of the whole page, so it moves to the page's end until `raiseBars`. Not under a dialog's veil: that
 * is as tall as the window, and what stands on it belongs there.
 */
export function lowerBars(/** @type {number} */ height) {
  const down = height - innerHeight
  if (down <= 4) return
  const fixed = [...document.querySelectorAll('body *')].filter((el) =>
    getComputedStyle(el).position === 'fixed' && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
  const box = (/** @type {Element} */ el) => el.getBoundingClientRect()
  const veil = (/** @type {Element} */ el) =>
    box(el).height > innerHeight * 0.9 && box(el).width > innerWidth * 0.9 && getComputedStyle(el).pointerEvents !== 'none'
  if (document.querySelector('dialog:modal') || fixed.some(veil)) return
  const bars = fixed.filter((el) => box(el).height > 0 && box(el).top > innerHeight / 2 && box(el).bottom <= innerHeight + 1 && innerHeight - box(el).bottom < 40)
  const style = (/** @type {Element} */ el) => /** @type {HTMLElement} */ (el).style
  const w = /** @type {any} */ (window)
  w.__atlasBars = bars.filter((el) => !bars.some((b) => b !== el && b.contains(el))).map((el) => {
    const was = el.getAttribute('style')
    const { translate } = getComputedStyle(el)
    const [x = '0px', y = '0px'] = translate === 'none' ? [] : translate.split(' ')
    style(el).setProperty('transition', 'none', 'important')
    style(el).setProperty('translate', `${x} calc(${y} + ${down}px)`, 'important')
    return [el, was]
  })
}

/** Runs in the page. */
export function raiseBars() {
  const w = /** @type {any} */ (window)
  for (const [el, was] of w.__atlasBars ?? []) was === null ? el.removeAttribute('style') : el.setAttribute('style', was)
  w.__atlasBars = []
}
