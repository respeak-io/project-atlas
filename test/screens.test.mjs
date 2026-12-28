/** The Screens view of the built viewer in a browser: one screen with its doors and wires, and the sheet. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

/** Enough for a sheet that scrolls. The first page is three windows high, with a door in the first and in the last. */
const COUNT = 40
const id = (/** @type {number} */ n) => `s${n}--desktop`
const HIGH = 2700

beforeAll(async () => {
  browser = await chromium.launch()
  tmp = mkdtempSync(join(tmpdir(), 'atlas-screens-'))
  await build({ root: fileURLToPath(new URL('../viewer', import.meta.url)), logLevel: 'silent', build: { outDir: join(tmp, 'viewer'), emptyOutDir: true } })
  const page = await browser.newPage()
  const webp = (/** @type {number} */ h) => page.evaluate(async (h) => {
    const c = new OffscreenCanvas(720, h)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
    g.fillStyle = '#cde'
    g.fillRect(0, 0, 720, h)
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/webp' })).arrayBuffer())]
  }, h)
  const [short, long] = [Buffer.from(await webp(450)), Buffer.from(await webp(HIGH / 2))]
  await page.close()

  const box = (/** @type {number} */ y) => ({ x: 100, y, w: 200, h: 40 })
  const screens = Array.from({ length: COUNT }, (_, n) => {
    const at = `screens/${id(n)}`
    mkdirSync(join(tmp, 'atlas', at), { recursive: true })
    for (const f of ['shot.webp', 'thumb.webp']) writeFileSync(join(tmp, 'atlas', at, f), n ? short : long)
    // On the second screen one button of which the capture does not know which of two ways it leads.
    writeFileSync(join(tmp, 'atlas', at, 'spots.json'), JSON.stringify(n === 1 ? [{ ...box(300), label: 'Go on', href: null }] : n ? [] : [{ ...box(2400), label: 'Elsewhere', href: '/nowhere#here' }]))
    return {
      id: id(n), screen: `s${n}`, device: 'desktop', theme: 'light', area: n < 20 ? 'first' : 'second', group: 'G', title: `Screen ${n}`, actor: null, locale: 'en', path: `/${n}`, journey: null, n,
      size: { w: 1440, h: n ? 900 : HIGH }, clipped: false, shot: `${at}/shot.webp`, thumb: `${at}/thumb.webp`, page: null, spots: `${at}/spots.json`, checks: null, notes: [],
    }
  })
  const edge = (/** @type {number} */ from, /** @type {number} */ to, /** @type {any} */ o) => ({ from: id(from), to: id(to), via: 'link', step: false, label: `To ${to}`, rect: null, count: 1, global: false, ...o })
  const atlas = {
    format: 'atlas/2', product: 'Fixture', locale: 'en', capturedAt: '2026-12-24T12:00:00Z', commit: null, branch: null,
    devices: { desktop: { label: 'Desktop', width: 1440, height: 900, touch: false } },
    areas: [{ id: 'first', name: 'First', blurb: '' }, { id: 'second', name: 'Second', blurb: '' }], actors: {}, screens,
    edges: [edge(0, 5, { rect: box(200), step: true }), edge(0, 7, { via: 'click', rect: box(2500) }), edge(9, 0, { rect: box(100) }), edge(1, 3, { via: null, step: true }), edge(1, 4, { via: null, step: true })],
    stories: [], findings: [], failed: [],
  }
  expect(problems(atlas)).toEqual([])
  writeFileSync(join(tmp, 'atlas/atlas.json'), JSON.stringify(atlas))
  files = await serve({ '/': join(tmp, 'viewer'), '/atlas/': join(tmp, 'atlas') })
})
afterAll(async () => {
  await files?.close()
  await browser?.close()
  rmSync(tmp, { recursive: true, force: true })
})

async function open(/** @type {string} */ hash, width = 1300) {
  const page = await browser.newPage({ viewport: { width, height: 760 } })
  /** @type {string[]} */
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${files.url}/?atlas=atlas/&theme=dark${hash}`)
  await page.locator('.one, .sheet').waitFor()
  return { page, errors, hash: () => page.evaluate(() => location.hash) }
}

/** How far the ends of the wire to `to` are from its button and from its card, in pixels. */
const ends = (/** @type {import('playwright').Page} */ page, /** @type {string} */ to) => page.evaluate((to) => {
  const at = `[data-to="${to}"]`
  const path = /** @type {SVGPathElement | null} */ (document.querySelector(`.wire:not(.is-was)${at} path`))
  if (!path) return null
  const box = (/** @type {string} */ s) => /** @type {Element} */ (document.querySelector(s)).getBoundingClientRect()
  const mid = (/** @type {DOMRect} */ r) => r.top + r.height / 2
  const top = box('.one-stage').top
  return Math.max(Math.abs(path.getPointAtLength(0).y + top - mid(box(`.door${at}`))), Math.abs(path.getPointAtLength(path.getTotalLength()).y + top - mid(box(`.is-out > .way${at}`))))
}, to)

test('arrows walk along the strip, in place and without a trail for Back', async () => {
  const { page, hash, errors } = await open(`#screens?at=${id(1)}`)
  const before = await page.evaluate(() => history.length)
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  // Before the address says so.
  expect(await page.locator('.one-title h2').textContent()).toBe('Screen 4')
  await expect.poll(hash).toBe(`#screens?at=${id(4)}`)
  expect(await page.evaluate(() => history.length)).toBe(before)
  expect(await page.locator('.film-one[aria-current]').count()).toBe(1)
  // The next key counts from what is shown, not from what the address still says.
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Space')
  await expect.poll(hash).toBe(`#map?at=${id(5)}`)
  expect(errors).toEqual([])
  await page.close()
})

test('a wire lands on its button and on its card, wherever the page is scrolled to', async () => {
  for (const width of [1500, 1100, 1000]) {
    const { page } = await open(`#screens?at=${id(0)}`, width)
    await page.locator('.door').first().waitFor()
    await expect.poll(() => ends(page, id(5))).toBeLessThan(0.6)
    // The other button is two windows further down.
    expect(await ends(page, id(7))).toBe(null)
    expect(await page.locator(`.is-out > .way[data-to="${id(7)}"]`).getAttribute('class')).toContain('is-down')
    await page.locator('.pic-win').evaluate((el) => (el.scrollTop = 90))
    await expect.poll(() => ends(page, id(5))).toBeLessThan(0.6)
    await page.keyboard.press('End')
    await expect.poll(() => ends(page, id(7))).toBeLessThan(0.6)
    expect(await ends(page, id(5))).toBe(null)
    await page.close()
  }
})

test('doors lead on by click, digit and Enter, and Back leads back', async () => {
  const { page, hash } = await open(`#screens?at=${id(0)}`)
  await page.keyboard.press('2')
  await expect.poll(hash).toBe(`#screens?at=${id(7)}`)
  await page.goBack()
  await expect.poll(hash).toBe(`#screens?at=${id(0)}`)
  await page.keyboard.press('Enter')
  await expect.poll(hash).toBe(`#screens?at=${id(5)}`)
  await page.goBack()
  await page.locator(`.door[data-to="${id(5)}"]`).click()
  await expect.poll(hash).toBe(`#screens?at=${id(5)}`)
  await page.close()
})

test('a button that may lead to several screens lets one choose; Escape closes only the choice', async () => {
  const { page, hash } = await open(`#screens?at=${id(1)}`)
  const door = page.locator('.door[aria-haspopup=dialog]')
  await door.click()
  const pick = page.getByRole('dialog', { name: 'Where it may lead' })
  expect(await pick.getByRole('button').allTextContents()).toEqual(['Screen 3', 'Screen 4'])
  await page.keyboard.press('Escape')
  expect(await pick.isHidden()).toBe(true)
  expect(await hash()).toBe(`#screens?at=${id(1)}`)
  await door.click()
  await pick.getByRole('button', { name: 'Screen 4' }).click()
  await expect.poll(hash).toBe(`#screens?at=${id(4)}`)
  await page.close()
})

test('I shows what is known, and what an agent can be given', async () => {
  const { page } = await open(`#screens?at=${id(0)}`)
  await page.keyboard.press('i')
  await page.getByText('Copy brief for an agent').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.locator('.info').getByText('/1', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  expect(await page.locator('.info').isHidden()).toBe(true)
  await page.close()
})

test('the sheet is where it was left, by Escape and by G', async () => {
  const { page, hash, errors } = await open('#screens?sheet=1')
  const top = () => page.locator('.sheet-body').evaluate((el) => el.scrollTop)
  await page.locator('.sheet-body').evaluate((el) => (el.scrollTop = 400))
  const was = await top()
  expect(was).toBeGreaterThan(200)
  const seen = await page.evaluate(() => /** @type {HTMLElement} */ ([...document.querySelectorAll('.sheet-cell')].find((x) => {
    const r = x.getBoundingClientRect()
    return r.top > 200 && r.bottom < 700
  })).dataset.id)
  await page.locator(`.sheet-cell[data-id="${seen}"]`).click()
  await expect.poll(hash).toBe(`#screens?at=${seen}`)
  await page.keyboard.press('Escape')
  await expect.poll(hash).toContain('sheet=1')
  expect(await top()).toBe(was)
  await page.keyboard.press('g')
  await expect.poll(hash).toBe(`#screens?at=${seen}`)
  await page.keyboard.press('g')
  await expect.poll(hash).toContain('sheet=1')
  expect(await top()).toBe(was)
  expect(errors).toEqual([])
  await page.close()
})

test('the head and the rail of the sheet name the same area, all the way down', async () => {
  const { page } = await open('#screens?sheet=1')
  const names = () => page.evaluate(() => [document.querySelector('.sheet-place b')?.textContent, document.querySelector('.rail [aria-current] ')?.textContent])
  const high = await page.locator('.sheet-body').evaluate((el) => el.scrollHeight - el.clientHeight)
  const seen = new Set()
  for (let y = 60; y < high; y += 90) {
    await page.locator('.sheet-body').evaluate((el, y) => (el.scrollTop = y), y)
    await page.waitForTimeout(60)
    const [head, rail] = await names()
    seen.add(head)
    expect(rail, `at ${y}`).toContain(head)
  }
  expect([...seen]).toEqual(['First', 'Second'])
  await page.close()
})

test('a picture that is missing says so, and no wire comes out of it', async () => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 760 } })
  await page.route(`**/${id(0)}/*.webp`, (r) => r.abort())
  await page.goto(`${files.url}/?atlas=atlas/#screens?at=${id(0)}`)
  await page.getByText('This picture could not be loaded').waitFor()
  await expect.poll(() => page.locator('.wire').count()).toBe(0)
  await page.close()
})

test('F shows every page of the sheet in its whole height, and the next row begins below', async () => {
  const { page, hash, errors } = await open('#screens?sheet=1')
  const at = async (/** @type {number} */ n) => /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator(`.sheet-cell[data-id="${id(n)}"]`).boundingBox())
  expect((await at(0)).height).toBeCloseTo((await at(1)).height)
  await page.keyboard.press('f')
  await expect.poll(hash).toContain('full=1')
  // The pictures glide to their places first.
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
  const [long, short] = [await at(0), await at(1)]
  expect(long.height / short.height).toBeCloseTo(3, 1)
  expect(long.y).toBeCloseTo(short.y)
  const next = await page.evaluate((y) => Math.min(...[...document.querySelectorAll('.sheet-cell')].map((x) => x.getBoundingClientRect().top).filter((t) => t > y + 5)), long.y)
  expect(next).toBeGreaterThan(long.y + long.height)
  await page.keyboard.press('f')
  await expect.poll(hash).not.toContain('full')
  expect(errors).toEqual([])
  await page.close()
})

test('a link to a page without a picture is named, and leads to where it is', async () => {
  const { page, errors } = await open(`#screens?at=${id(0)}`)
  await page.locator('.ways-gone summary').click()
  await page.locator('.ways-gone .link', { hasText: '/nowhere' }).click()
  await expect.poll(() => page.locator('.pic-win').evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
  await expect.poll(() => page.locator('.door[data-gone]').evaluate((el) => el.classList.contains('is-hot'))).toBe(true)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.locator('.ways-gone').getByRole('button', { name: 'Copy the address' }).click()
  await page.getByRole('button', { name: 'Copied 1 address' }).waitFor()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('/nowhere')
  expect(errors).toEqual([])
  await page.close()
})
