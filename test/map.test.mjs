/** The map of the built viewer in a browser: what it paints, and when. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { problems } from '../src/format.mjs'
import { serve } from '../src/serve.mjs'

/** @type {import('playwright').Browser} */
let browser
/** @type {string} */
let tmp
/** @type {Awaited<ReturnType<typeof serve>>} */
let files

const NAMES = ['one', 'two', 'three', 'four', 'five', 'six']
/** As a capture makes them: the screenshot at two pixels for one, the thumbnail half the page. */
const SHOT = { w: 2880, h: 1800 }
/** One page is four windows long. */
const LONG = 'six'
beforeAll(async () => {
  browser = await chromium.launch()
  tmp = mkdtempSync(join(tmpdir(), 'atlas-map-'))
  await build({ root: fileURLToPath(new URL('../viewer', import.meta.url)), logLevel: 'silent', build: { outDir: join(tmp, 'viewer'), emptyOutDir: true } })
  const page = await browser.newPage()
  const webp = (/** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ n) => page.evaluate(async ([w, h, n]) => {
    const c = new OffscreenCanvas(w, h)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
    g.fillStyle = `hsl(${n * 60} 60% 80%)`
    g.fillRect(0, 0, w, h)
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 0.8 })).arrayBuffer())]
  }, /** @type {const} */ ([w, h, n]))
  const screens = []
  for (const [n, name] of NAMES.entries()) {
    const windows = name === LONG ? 4 : 1
    const at = `screens/${name}--desktop`
    mkdirSync(join(tmp, 'atlas', at), { recursive: true })
    writeFileSync(join(tmp, 'atlas', at, 'shot.webp'), Buffer.from(await webp(SHOT.w, SHOT.h * windows, n)))
    writeFileSync(join(tmp, 'atlas', at, 'thumb.webp'), Buffer.from(await webp(720, 450 * windows, n)))
    writeFileSync(join(tmp, 'atlas', at, 'spots.json'), '[]')
    screens.push({
      id: `${name}--desktop`, screen: name, device: 'desktop', theme: 'light', area: n < 3 ? 'first' : 'second', group: 'G', title: `Screen ${name}`, actor: null, locale: 'en', path: `/${name}`, journey: null, n,
      size: { w: 1440, h: 900 * windows }, clipped: false, shot: `${at}/shot.webp`, thumb: `${at}/thumb.webp`, page: null, spots: `${at}/spots.json`, checks: null, notes: [],
    })
  }
  const edge = (/** @type {string} */ from, /** @type {string} */ to, /** @type {number} */ y) => ({ from: `${from}--desktop`, to: `${to}--desktop`, via: 'link', step: y < 100, label: to, rect: { x: 40, y, w: 200, h: 40 }, count: 1, global: false })
  const atlas = {
    format: 'atlas/2', product: 'Fixture', locale: 'en', capturedAt: '2026-12-24T12:00:00Z', commit: null, branch: null,
    devices: { desktop: { label: 'Desktop', width: 1440, height: 900, touch: false } },
    areas: [{ id: 'first', name: 'First', blurb: '' }, { id: 'second', name: 'Second', blurb: '' }],
    actors: {}, screens, edges: [edge('one', 'five', 300), edge('one', 'two', 50), edge('two', 'three', 50)], stories: [], findings: [], failed: [],
  }
  expect(problems(atlas)).toEqual([])
  writeFileSync(join(tmp, 'atlas/atlas.json'), JSON.stringify(atlas))
  await page.close()
  files = await serve({ '/': join(tmp, 'viewer'), '/atlas/': join(tmp, 'atlas') })
})
afterAll(async () => {
  await files?.close()
  await browser?.close()
  rmSync(tmp, { recursive: true, force: true })
})

async function open(hash = '#map', /** @type {import('playwright').BrowserContextOptions} */ o = {}) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 760 }, ...o })
  const page = await context.newPage()
  /** @type {string[]} */
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  // Counts what the map paints, and how large the pictures are that it paints with.
  await page.addInitScript(() => {
    const seen = /** @type {any} */ (window).seen = { asked: 0, painted: 0, blown: 0, wide: 0 }
    const raf = window.requestAnimationFrame
    window.requestAnimationFrame = (f) => (seen.asked++, raf(f))
    const draw = /** @type {any} */ (CanvasRenderingContext2D.prototype.drawImage)
    CanvasRenderingContext2D.prototype.drawImage = /** @type {any} */ (function (/** @type {any[]} */ ...a) {
      // @ts-ignore
      if (this.canvas.className === 'map-canvas') Object.assign(seen, { painted: seen.painted + 1, wide: a[0].width, blown: (a[3] * this.getTransform().a) / a[0].width })
      // @ts-ignore
      return draw.apply(this, a)
    })
  })
  await page.goto(`${files.url}/${hash}`)
  await page.locator('.map-canvas').waitFor()
  const seen = () => page.evaluate(() => ({ .../** @type {any} */ (window).seen }))
  return {
    page, context, errors, seen,
    hash: () => page.evaluate(() => location.hash),
    /** Until nothing was asked for in half a second; and how much was painted in the whole second after. */
    async rest() {
      await expect.poll(async () => {
        const { asked } = await seen()
        await page.waitForTimeout(500)
        return (await seen()).asked - asked
      }, { timeout: 12000, interval: 0 }).toBe(0)
      const a = await seen()
      await page.waitForTimeout(1000)
      const b = await seen()
      return [b.asked - a.asked, b.painted - a.painted]
    },
    /** The middle of a screen, in the window. */
    async middle(/** @type {string} */ name) {
      const key = page.locator(`[data-id="${name}--desktop"]`)
      await key.focus()
      await page.waitForTimeout(150)
      const b = /** @type {{ x: number, y: number, width: number, height: number }} */ (await key.boundingBox())
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    },
  }
}

test('at rest no frame is painted: after the first sight, with a screen chosen, and under a pointer', async () => {
  const { page, context, rest, seen, middle, errors } = await open()
  expect(await rest()).toEqual([0, 0])
  const { x, y } = await middle('one')
  await page.mouse.click(x, y)
  await page.locator('.map-place').waitFor()
  await page.waitForTimeout(600)
  // The dashes still run.
  const a = await seen()
  await page.waitForTimeout(300)
  expect((await seen()).painted).toBeGreaterThan(a.painted)
  expect(await rest()).toEqual([0, 0])
  await page.keyboard.press('Escape')
  await page.mouse.move(x, y + 3)
  await page.locator('.map-tip').waitFor()
  expect(await rest()).toEqual([0, 0])
  expect(errors).toEqual([])
  await context.close()
}, 40000)

test('close up the screenshot itself is painted, and never blown up further than a quarter', async () => {
  const { page, context, rest, seen, middle, errors } = await open()
  /** @type {string[]} */
  const loaded = []
  page.on('request', (r) => loaded.push(r.url().split('/').slice(-2).join('/')))
  await rest()
  // The painter shows the chosen one last, so what was painted last is that one.
  const { x, y } = await middle('two')
  await page.mouse.move(x, y)
  for (let i = 0; i < 30; i++) {
    await page.mouse.wheel(0, -240)
    await page.waitForTimeout(16)
  }
  await rest()
  expect(loaded).toContain('two--desktop/shot.webp')
  const { wide, blown } = await seen()
  expect(wide).toBe(SHOT.w)
  expect(blown).toBeGreaterThan(1.2)
  expect(blown).toBeLessThan(1.26)
  expect(errors).toEqual([])
  await context.close()
}, 40000)

test('the keyboard: arrows choose, a number goes through a door, Space opens, Escape lets go and shows all', async () => {
  const { page, context, hash, errors } = await open()
  await page.waitForTimeout(700)
  await page.keyboard.press('ArrowRight')
  await expect.poll(hash).toBe('#map?at=one--desktop')
  // As the buttons stand on the page.
  await expect.poll(() => page.locator('.map-ways .map-way b').allTextContents()).toEqual(['Screen two', 'Screen five'])
  await page.keyboard.press('1')
  await expect.poll(hash).toBe('#map?at=two--desktop')
  await page.keyboard.press('ArrowLeft')
  await expect.poll(hash).toBe('#map?at=one--desktop')
  await page.keyboard.press('2')
  await expect.poll(hash).toBe('#map?at=five--desktop')
  await page.keyboard.press('+')
  await expect.poll(() => page.locator('.map-percent').textContent()).toContain('%')
  await page.keyboard.press('Escape')
  await expect.poll(hash).toBe('#map')
  await page.keyboard.press('Escape')
  await expect.poll(() => page.locator('.map-percent').textContent()).toBe('Fit')
  await page.keyboard.press('Space')
  await expect.poll(hash).toContain('#screens')
  expect(errors).toEqual([])
  await context.close()
})

test('the hint goes with the first screen that is chosen, and does not come back', async () => {
  const { page, context, middle, errors } = await open()
  await page.locator('.map-hint').waitFor()
  const { x, y } = await middle('one')
  await page.mouse.click(x, y)
  await page.locator('.map-hint').waitFor({ state: 'hidden' })
  await page.goto(`${files.url}/#map`)
  await page.reload()
  await page.locator('.map-jump').waitFor()
  expect(await page.locator('.map-hint').isHidden()).toBe(true)
  expect(errors).toEqual([])
  await context.close()
})

test('the hint never costs the legend its room, however wide the window is', async () => {
  const before = { ...JSON.parse(readFileSync(join(tmp, 'atlas/atlas.json'), 'utf8')), capturedAt: '2026-12-23T12:00:00Z' }
  const { page, context, errors } = await open()
  await page.route('**/before/atlas.json', (r) => r.fulfill({ json: before }))
  await page.goto(`${files.url}/?atlas=atlas/&before=before/#map`)
  await page.locator('.map-layer.is-changed').waitFor()
  await page.locator('.map-here').evaluate((el) => (el.textContent = 'An area with quite a long name'))
  for (const width of [660, 870, 981, 1024, 1130, 1200]) {
    await page.setViewportSize({ width, height: 760 })
    const [legend, ...row] = await page.evaluate(() => ['.map-layers', '.map-jump', '.map-hint', '.map-zoom'].flatMap((s) => {
      const el = /** @type {HTMLElement} */ (document.querySelector(s))
      const { left, right } = el.getBoundingClientRect()
      return right > left ? [{ left, right, cut: el.scrollWidth - el.clientWidth }] : []
    }))
    expect([legend, ...row].map((x) => x.cut), `${width}`).toEqual([0, ...row.map(() => 0)])
    for (const x of row) expect(x.right <= legend.left || x.left >= legend.right, `${width}`).toBe(true)
    expect(Math.max(...row.map((x) => x.right))).toBeLessThanOrEqual(width)
  }
  expect(errors).toEqual([])
  await context.close()
})

test('plus and minus keep the chosen screen where it is', async () => {
  const { page, context } = await open('#map?at=six--desktop')
  await page.waitForTimeout(900)
  const at = async () => {
    const b = /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator('[data-id="six--desktop"]').boundingBox())
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, wide: b.width }
  }
  await page.locator('[data-id="six--desktop"]').focus()
  await page.waitForTimeout(200)
  const was = await at()
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('+')
    await page.waitForTimeout(700)
  }
  const now = await at()
  expect(now.wide).toBeGreaterThan(was.wide * 2)
  // The chosen point is the middle of the card with its name, a little below the one of the picture.
  expect(Math.hypot(now.x - was.x, now.y - was.y)).toBeLessThan(40)
  await context.close()
})

test('a double click opens the screen, and Back comes to the same place', async () => {
  const { page, context, middle, hash, errors } = await open()
  await page.waitForTimeout(700)
  const { x, y } = await middle('four')
  await page.mouse.dblclick(x, y)
  await expect.poll(hash).toContain('#screens?at=four--desktop')
  await page.goBack()
  await expect.poll(hash).toContain('#map')
  await page.locator('.map-canvas').waitFor()
  expect(errors).toEqual([])
  await context.close()
})

test('a double click shows no card on its way, a single one does after a moment', async () => {
  const { page, context, middle, hash } = await open()
  await page.evaluate(() => {
    const w = /** @type {any} */ (window)
    w.cards = 0
    const look = () => {
      const c = document.querySelector('.map-place')
      if (c && !(/** @type {HTMLElement} */ (c).hidden) && c.getClientRects().length && getComputedStyle(c).visibility !== 'hidden') w.cards++
      requestAnimationFrame(look)
    }
    look()
  })
  const { x, y } = await middle('four')
  await page.mouse.dblclick(x, y)
  await expect.poll(hash).toBe('#screens?at=four--desktop')
  await page.waitForTimeout(700)
  expect(await page.evaluate(() => /** @type {any} */ (window).cards)).toBe(0)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)
  await page.keyboard.press('Escape')
  await expect.poll(hash).toBe('#map')
  await page.mouse.click(x, y)
  await page.getByText('Open large').waitFor()
  await context.close()
})

test('the list of areas is walked with the arrows, and they do not reach the map', async () => {
  const { page, context, hash } = await open()
  await page.locator('.map-jump').click()
  const at = () => page.evaluate(() => document.activeElement?.textContent)
  expect(await at()).toContain('All areas')
  await page.keyboard.press('ArrowDown')
  expect(await at()).toContain('First')
  await page.keyboard.press('End')
  expect(await at()).toContain('Second')
  await page.keyboard.press('ArrowDown')
  expect(await at()).toContain('All areas')
  expect(await hash()).toMatch(/^(#map)?$/)
  await page.keyboard.press('Escape')
  expect(await page.locator('.map-jump').getAttribute('aria-expanded')).toBe('false')
  await context.close()
})

test('who wants no motion gets none', async () => {
  const { page, context, seen, middle, rest, errors } = await open('#map', { reducedMotion: 'reduce' })
  await rest()
  const { x, y } = await middle('one')
  await page.mouse.click(x, y)
  await page.waitForTimeout(400)
  const a = await seen()
  await page.waitForTimeout(700)
  expect((await seen()).painted).toBe(a.painted)
  expect(errors).toEqual([])
  await context.close()
}, 20000)

test('every page in its whole height: by the button and by F, sharp far down, and the others stay as they are', async () => {
  const { page, context, rest, seen, hash, middle, errors } = await open()
  await rest()
  // Only the one that has the focus lies where its picture is.
  const box = async (/** @type {string} */ name) => {
    await middle(name)
    return /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator(`[data-id="${name}--desktop"]`).boundingBox())
  }
  const button = page.getByRole('button', { name: 'Full pages' })
  await button.click()
  await expect.poll(hash).toBe('#map?full=1')
  expect(await button.getAttribute('aria-pressed')).toBe('true')
  await rest()
  const short = await box('one')
  expect(short.height / short.width).toBeCloseTo(0.625, 1)
  const at = await box(LONG)
  expect(at.height / at.width).toBeCloseTo(2.5, 1)
  // Its third window, close up: a piece of the screenshot, not all of it.
  await page.mouse.move(at.x + at.width / 2, at.y + at.height * 0.6)
  for (let i = 0; i < 30; i++) {
    await page.mouse.wheel(0, -240)
    await page.waitForTimeout(16)
  }
  await rest()
  const { wide, blown } = await seen()
  expect(wide).toBe(SHOT.w)
  expect(blown).toBeLessThan(1.26)
  await page.keyboard.press('f')
  await expect.poll(hash).toBe('#map')
  expect(errors).toEqual([])
  await context.close()
}, 40000)
