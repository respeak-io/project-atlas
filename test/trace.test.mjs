/** Which commit gets which change, with drawn captures instead of an app: each state is what one commit looks like. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { compare } from '../src/compare.mjs'
import { itemsOf, trace } from '../src/trace.mjs'

/** @typedef {{ main?: string, foot?: string, cls?: string, journey?: string, n?: number, device?: string }} Look  the colours of a page and of its footer */
/** @type {string} */
let tmp
/** @type {import('playwright').Browser} */
let browser
/** @type {import('playwright').Page} */
let page
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'atlas-trace-'))
  browser = await chromium.launch()
  page = await browser.newPage()
})
afterAll(async () => {
  await browser?.close()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
})

const [GREY, BLUE, ORANGE, RED] = ['#dddddd', '#223355', '#cc5500', '#aa1111']
/** @type {Map<string, Buffer>} */
const drawn = new Map()
const draw = async (/** @type {string} */ main, /** @type {string} */ foot) => {
  const key = main + foot
  const got = drawn.get(key) ?? Buffer.from(await page.evaluate(async ([main, foot]) => {
    const c = new OffscreenCanvas(200, 260)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
    for (const [colour, ...box] of /** @type {[string, number, number, number, number][]} */ ([['white', 0, 0, 200, 200], [main, 40, 50, 120, 70], [foot, 0, 200, 200, 60]])) {
      g.fillStyle = colour
      g.fillRect(...box)
    }
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]
  }, [main, foot]))
  drawn.set(key, got)
  return got
}
let n = 0
/** @param {Record<string, Look>} screens @param {string[]} [failed] journeys that broke off */
async function state(screens, failed = []) {
  const dir = join(tmp, `state-${++n}`)
  mkdirSync(dir)
  const all = []
  for (const [name, { main = BLUE, foot = GREY, cls = 'footer.site', journey = null, n = 0, device = 'phone' }] of Object.entries(screens)) {
    writeFileSync(join(dir, `${name}.png`), await draw(main, foot))
    all.push({
      id: `${name}--${device}`, screen: name, device, theme: 'light', area: 'a', group: '', title: name, actor: null, locale: 'en', path: `/${name}`, journey, n, size: { w: 200, h: 260 }, clipped: false,
      shot: `${name}.png`, thumb: `${name}.png`, page: null, spots: `${name}.json`, checks: null, notes: [], parts: [{ key: cls, name: 'Footer', x: 0, y: 200, w: 200, h: 60 }],
    })
  }
  const device = { label: 'D', width: 200, height: 260, touch: false }
  const atlas = /** @type {any} */ ({
    format: 'atlas/2', product: 'x', locale: 'en', capturedAt: new Date(1e12 + n * 1000).toISOString(), commit: `c${n}`, branch: null, devices: { phone: device, tv: device }, areas: [{ id: 'a', name: 'A', blurb: '' }],
    actors: {}, screens: all, edges: [], stories: [], findings: [], failed: failed.map((journey) => ({ journey, device: 'phone', error: 'x' })),
  })
  writeFileSync(join(dir, 'atlas.json'), JSON.stringify(atlas))
  return { dir, atlas }
}
/**
 * The number of each commit that is found for each change, or a range where it is one of several.
 * @param {(at: number) => ReturnType<typeof state>} of state 0 is before the first commit @param {number} last
 * @param {{ first?: Awaited<ReturnType<typeof state>>, only?: (ids: string[] | null) => void }} [o] `first`: the earlier capture, when the commits start elsewhere
 */
async function commits(of, last, { first, only } = {}) {
  const all = await Promise.all(Array.from({ length: last + 1 }, (_, i) => i)).then(async (is) => {
    const out = []
    for (const i of is) out.push(await of(i))
    return out
  })
  const earlier = first ?? all[0]
  const diff = await compare(earlier.dir, all[last].dir, { sameConfig: true })
  const items = itemsOf(diff)
  const found = new Map()
  await trace({ diff, first: earlier, last: all[last], states: all.map((s, i) => (i === last || (!i && !first) ? s : null)), items, found, dir: join(tmp, `pairs-${n}`), take: async (at, ids) => (only?.(ids), all[at]) })
  return Object.fromEntries(items.map((i) => [i.key ?? i.screen.split('--')[0], found.get(i).map((/** @type {import('../src/trace.mjs').Stretch} */ s) => (s.to - s.from === 1 ? s.to : `${s.from + 1}-${s.to}`))]))
}
const names = ['home', 'shop', 'about']

test('a new footer is no change of a screen that came meanwhile', async () => {
  const got = await commits((i) => state({ home: { foot: i < 6 ? GREY : BLUE }, shop: { foot: i < 6 ? GREY : BLUE }, ...(i >= 2 ? { news: { foot: i < 6 ? GREY : BLUE } } : {}) }), 8)
  expect(got).toEqual({ 'footer.site': [6], news: [2] })
})

test('a footer whose class was renamed later is the same footer', async () => {
  const got = await commits((i) => state(Object.fromEntries(names.map((id) => [id, { main: id === 'home' && i >= 5 ? ORANGE : BLUE, foot: i < 2 ? GREY : RED, cls: i < 6 ? 'footer.old' : 'footer.new' }]))), 8)
  expect(got).toEqual({ 'footer.new': [2], home: [5] })
})

test('a journey that breaks for a while does not make its screens new again', async () => {
  const got = await commits((i) => {
    const broken = i === 3 || i === 4
    return state({ home: {}, ...(broken ? {} : { one: { journey: 'walk' } }), ...(i >= 2 && !broken ? { two: { journey: 'walk', n: 1 } } : {}) }, i < 2 || broken ? ['walk'] : [])
  }, 8)
  expect(got).toEqual({ two: [2] })
})

test('where the commits start before the earlier capture and lack a screen, that capture has to do', async () => {
  const at = (/** @type {boolean} */ has, main = BLUE, foot = GREY) => state({ home: { foot }, ...(has ? { shop: { main, foot, journey: 'walk' } } : {}) }, has ? [] : ['walk'])
  const first = await at(true)
  expect(await commits((i) => (i < 2 ? at(false) : i < 4 ? at(true) : at(true, ORANGE, BLUE)), 5, { first })).toEqual({ 'footer.site': [4], shop: [4] })
})

test('a journey is run on all its devices: a picture does not say whose device it is from', async () => {
  /** @type {(string[] | null)[]} */
  const asked = []
  const got = await commits((i) => state({ home: {}, about: {}, table: { journey: 'game', device: 'tv', main: i < 3 ? BLUE : ORANGE }, hand: { journey: 'game', n: 1 } }), 4, { only: (ids) => void asked.push(ids) })
  expect(got).toEqual({ table: [3] })
  expect(new Set(asked.flat())).toEqual(new Set(['game--']))
})
