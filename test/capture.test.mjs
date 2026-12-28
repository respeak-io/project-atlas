import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { capture } from '../src/engine/capture.mjs'
import { compare } from '../src/compare.mjs'
import { problems } from '../src/format.mjs'
import { startApp } from './fixtures/app.mjs'

/** @type {Awaited<ReturnType<typeof startApp>>} */
let app
/** @type {string} */
let tmp
let n = 0
beforeAll(async () => {
  app = await startApp()
  tmp = mkdtempSync(join(tmpdir(), 'atlas-'))
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

const folder = () => join(tmp, `out-${n++}`)
const config = (/** @type {any} */ o) => ({
  product: 'Fixture', base: app.base, audit: false,
  devices: { desktop: { label: 'Desktop', width: 1000, height: 700 } },
  areas: [{ id: 'main', name: 'Main' }], actors: { guest: 'Guest', host: { label: 'Host' } },
  ...o,
})
const journey = (/** @type {string} */ id, /** @type {any} */ run, o = {}) => ({ id, area: 'main', group: 'G', actor: 'guest', run, ...o })
const json = (/** @type {string} */ out, /** @type {string} */ file) => JSON.parse(readFileSync(join(out, file), 'utf8'))
async function run(/** @type {any} */ c, /** @type {any} */ o = {}) {
  const out = o.out ?? folder()
  /** @type {string[]} */
  const lines = []
  const got = await capture(config(c), { out, log: (l) => lines.push(l), workers: 4, ...o })
  expect(problems(json(out, 'atlas.json'))).toEqual([])
  expect(existsSync(join(out, '.atlas-next'))).toBe(false)
  const edge = (/** @type {string} */ from, /** @type {string} */ to) => got.atlas.edges.find((e) => e.from === `${from}--desktop` && e.to === `${to}--desktop`)
  const spots = (/** @type {string} */ id) => /** @type {import('../src/format.mjs').Spot[]} */ (json(out, `screens/${id}--desktop/spots.json`))
  return { ...got, out, lines, edge, spots, html: (/** @type {string} */ id) => readFileSync(join(out, `screens/${id}--desktop/page.html`), 'utf8') }
}
const boxOf = (/** @type {any} */ p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })

describe('clicks become edges', () => {
  test('a link that loads another page, a form by its button and by Enter', async () => {
    const r = await run({
      journeys: [
        journey('links', async ({ page, go, shot }) => {
          await go('/')
          await shot('home', 'Home')
          await page.getByRole('link', { name: 'Shop' }).click()
          await shot('shop', 'Shop')
          await page.getByRole('link', { name: 'First' }).click()
          await shot('item', 'Item')
        }),
        journey('child', async ({ page, go, shot }) => {
          await go('/login')
          await shot('login', 'Sign in')
          await page.locator('#child').click()
          await shot('welcome', 'Welcome')
        }),
        journey('enter', async ({ page, go, shot }) => {
          await go('/login')
          await shot('login-2', 'Sign in')
          await page.getByLabel('Name').fill('Ann')
          await page.keyboard.press('Enter')
          await page.waitForURL('**/welcome')
          await shot('welcome-2', 'Welcome')
        }),
        journey('no-button', async ({ page, go, shot }) => {
          await go('/search')
          await shot('search', 'Search')
          await page.getByLabel('Words').press('Enter')
          await page.waitForURL('**/results*')
          await shot('results', 'Results')
        }),
      ],
    })
    expect(r.failed).toEqual([])
    const shop = r.spots('home').find((s) => s.label === 'Shop')
    expect(shop).toMatchObject({ kind: 'link', to: 'shop--desktop' })
    expect(r.edge('home', 'shop')).toMatchObject({ via: 'click', step: true, label: 'Shop', count: 1, rect: boxOf(shop) })
    // Links nobody pressed: exact address, and one that differs only in its number.
    expect(r.edge('home', 'login')).toMatchObject({ via: 'link', step: false, label: 'Sign in' })
    expect(r.edge('item', 'shop')).toMatchObject({ via: 'link', step: false })
    expect(r.spots('home').find((s) => s.label === 'Elsewhere')?.to).toBe(null)
    // The child was hit, the button is the door.
    const go = r.spots('login').find((s) => s.label === 'Go in')
    expect(go).toMatchObject({ w: 200, h: 40, to: 'welcome--desktop' })
    expect(r.edge('login', 'welcome')).toMatchObject({ via: 'click', label: 'Go in', rect: boxOf(go) })
    expect(r.edge('login-2', 'welcome-2')).toMatchObject({ via: 'click', label: 'Go in' })
    expect(r.edge('search', 'results')).toMatchObject({ via: null, step: true, rect: null, label: null })
  })

  test('client-side: elements drawn anew, a menu on the way, coming back', async () => {
    const r = await run({
      journeys: [
        journey('client', async ({ page, go, shot }) => {
          const press = (/** @type {string} */ name) => page.getByRole('button', { name }).click()
          await go('/app')
          await shot('start', 'Start')
          await press('Count') // draws everything again, at the same address
          await press('Start')
          await shot('list', 'List')
          await press('Seven')
          await shot('seven', 'Seven')
          await press('Back')
          await shot('list', 'List')
          await press('More')
          await press('About') // was hidden on the picture
          await shot('about', 'About')
        }),
      ],
    })
    expect(r.failed).toEqual([])
    expect(r.atlas.screens.map((s) => s.screen)).toEqual(['start', 'list', 'seven', 'about'])
    expect(r.atlas.screens.map((s) => s.n)).toEqual([0, 1, 2, 3])
    expect(r.edge('start', 'list')).toMatchObject({ via: 'click', label: 'Start' })
    expect(r.edge('list', 'seven')).toMatchObject({ via: 'click', label: 'Seven' })
    expect(r.edge('seven', 'list')).toMatchObject({ via: 'click', label: 'Back' })
    expect(r.edge('list', 'about')).toMatchObject({ via: 'click', label: 'More' })
    expect(r.atlas.edges).toHaveLength(4)
  })

  test('something else was pressed last: a step, but no button is blamed', async () => {
    const ways = /** @type {[string, (page: import('playwright').Page) => Promise<unknown>, string | null][]} */ ([
      ['card', (p) => p.locator('#card').click(), null],
      ['shadow', (p) => p.getByRole('button', { name: 'Deep' }).click(), null],
      ['framed', (p) => p.frameLocator('iframe').getByRole('button').click(), null],
      ['shortcut', (p) => p.keyboard.press('g'), null],
      ['hovered', (p) => p.locator('.row2').hover().then(() => p.locator('.gone').click()), null],
      ['menu', (p) => p.locator('#more').click().then(() => p.getByRole('button', { name: 'About' }).click()), 'More'],
      ['menu-twice', async (p) => {
        for (const id of ['More', 'Alerts', 'About']) await p.getByRole('button', { name: id }).click()
      }, 'More'],
      ['menu-then-card', (p) => p.locator('#more').click().then(() => p.locator('#card').click()), null],
    ])
    const r = await run({
      journeys: ways.map(([id, lead]) => journey(id, async ({ page, go, shot }) => {
        await go('/crowd')
        await shot(`${id}-a`, 'A')
        await page.locator('#like').click()
        await lead(page)
        await page.waitForURL('**/welcome')
        await shot(`${id}-b`, 'B')
      })),
    })
    expect(r.failed).toEqual([])
    for (const [id, , label] of ways) expect(r.edge(`${id}-a`, `${id}-b`), id).toMatchObject(label ? { via: 'click', step: true, label } : { via: null, step: true, label: null, rect: null })
  })

  test('back, forward and reload are no presses, and no steps', async () => {
    const r = await run({
      journeys: [journey('back', async ({ page, go, shot }) => {
        await go('/welcome')
        await go('/crowd')
        await shot('a', 'A')
        await page.locator('#like').click()
        await page.goBack()
        await shot('b', 'B')
        await page.goForward()
        await shot('c', 'C')
        await page.locator('#like').click()
        await page.reload()
        await shot('d', 'D')
      })],
    })
    expect(r.failed).toEqual([])
    expect(r.atlas.screens).toHaveLength(4)
    expect(r.atlas.edges.filter((e) => e.step)).toEqual([])
  })

  test('a button that only shows under the mouse is not the link around it', async () => {
    const r = await run({
      journeys: [
        journey('del', async ({ page, go, shot }) => {
          await go('/crowd')
          await shot('crowd', 'Crowd')
          await page.locator('.del').click()
          await shot('ask', 'Ask')
        }),
        journey('item', async ({ go, shot }) => {
          await go('/item/1')
          await shot('item', 'Item')
        }),
      ],
    })
    expect(r.failed).toEqual([])
    expect(r.edge('crowd', 'ask')).toMatchObject({ step: true, via: null, rect: null })
    expect(r.spots('crowd').find((s) => s.href === '/item/1')?.to).toBe('item--desktop')
    expect(r.atlas.screens.find((s) => s.screen === 'ask')?.state).toBe('dialog')
    expect(r.atlas.screens.find((s) => s.screen === 'crowd')?.state).toBeUndefined()
  })

  test('a link keeps its own target: other screens on the way, or sent on by the app', async () => {
    const r = await run({
      journeys: [
        journey('over', async ({ page, go, shot }) => {
          await go('/shop')
          await shot('shop', 'Shop')
          await page.getByRole('link', { name: 'Second' }).click()
          await page.getByRole('button', { name: 'Buy' }).click()
          await shot('bought', 'Bought')
        }),
        journey('sent', async ({ page, go, shot }) => {
          await go('/moved')
          await shot('moved', 'Moved')
          await page.getByRole('link', { name: 'Old address' }).click()
          await shot('welcome', 'Welcome')
        }),
        journey('there', async ({ go, shot }) => {
          await go('/item/2')
          await shot('item', 'Item')
          await go('/old')
          await shot('old', 'Old')
        }),
      ],
    })
    expect(r.failed).toEqual([])
    expect(r.edge('shop', 'bought')).toMatchObject({ step: true, via: null, rect: null })
    expect(r.edge('shop', 'item')).toMatchObject({ via: 'link', label: 'Second', step: false })
    expect(r.spots('shop').find((s) => s.label === 'Second')?.to).toBe('item--desktop')
    expect(r.edge('moved', 'welcome')).toMatchObject({ via: 'click', label: 'Old address' })
    expect(r.edge('moved', 'old')).toMatchObject({ via: 'link', label: 'Old address' })
    expect(r.spots('moved').find((s) => s.label === 'Old address')?.to).toBe('old--desktop')
  })

  test('an address typed in is no step, whatever is pressed after it, unless `from` says so', async () => {
    const r = await run({
      journeys: [
        journey('jump', async ({ page, go, shot }) => {
          await go('/app/list')
          await shot('a', 'A')
          await go('/welcome')
          await shot('b', 'B')
          await page.goto(`${app.base}/app`)
          await page.getByRole('button', { name: 'Start' }).click()
          await shot('c', 'C')
          await page.getByRole('button', { name: 'Seven' }).click()
          await go('/results')
          await shot('d', 'D')
          await go('/app/list')
          await page.getByRole('button', { name: 'Seven' }).click()
          await shot('e', 'E', { from: 'a' })
          await page.getByRole('button', { name: 'Back' }).click()
          await page.getByRole('button', { name: 'Seven' }).click()
          await shot('f', 'F', { from: 'd' })
        }),
      ],
    })
    expect(r.failed).toEqual([])
    expect(r.edge('a', 'b')).toBeUndefined()
    expect(r.edge('b', 'c')).toBeUndefined()
    expect(r.edge('c', 'd')).toBeUndefined()
    expect(r.edge('a', 'e')).toMatchObject({ step: true, via: 'click', label: 'Seven' })
    expect(r.edge('d', 'f')).toMatchObject({ step: true, via: null })
    expect(r.edge('e', 'f')).toBeUndefined()
  })

  test('a dialog: its door, its buttons, nothing of what is behind it', async () => {
    const r = await run({
      journeys: [
        journey('dialog', async ({ page, go, shot }) => {
          await go('/dialog')
          await shot('page', 'Page')
          await page.locator('#open').click()
          await shot('asked', 'Asked')
          await page.locator('#yes').click()
          await shot('done', 'Done')
        }),
      ],
    })
    expect(r.edge('page', 'asked')).toMatchObject({ via: 'click', label: 'Open' })
    expect(r.edge('asked', 'done')).toMatchObject({ via: 'click', label: 'Yes' })
    expect(r.spots('page').map((s) => s.label)).toEqual(['Open', 'Far below'])
    expect(r.spots('asked').map((s) => s.label)).toEqual(['Yes', 'No'])
    expect(r.html('asked')).toMatch(/<dialog[^>]*data-atlas-open/)
  })

  test('a frame, a new tab, a second person, a screen said to come from elsewhere', async () => {
    const r = await run({
      journeys: [
        journey('frame', async ({ page, go, shot }) => {
          await go('/frame')
          await shot('frame', 'Frame')
          await page.frameLocator('iframe').getByRole('button').click()
          await page.getByText('Told').waitFor()
          await shot('told', 'Told')
        }),
        journey('tab', async ({ page, go, shot }) => {
          await go('/shop')
          await shot('shop', 'Shop')
          const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#new').click()])
          await shot('tab', 'Tab', { page: tab })
          await page.getByRole('link', { name: 'Second' }).click()
          await shot('second', 'Second')
        }),
        journey('two', async ({ page, go, shot, open }) => {
          await go('/app')
          await shot('mine', 'Mine')
          const other = await open('host')
          await go('/app/list', other)
          await shot('theirs', 'Theirs', { page: other })
          await page.getByRole('button', { name: 'Start' }).click()
          await other.getByRole('button', { name: 'Seven' }).click()
          await shot('mine-2', 'Mine')
          await shot('theirs-2', 'Theirs', { page: other })
        }),
        journey('elsewhere', async ({ page, go, shot }) => {
          await go('/login')
          await page.getByRole('button').click()
          await page.waitForURL('**/welcome')
          await shot('in', 'In', { from: 'door' })
        }),
        journey('door', async ({ go, shot }) => {
          await go('/login')
          await shot('door', 'Door')
        }),
      ],
    })
    expect(r.failed).toEqual([])
    expect(r.edge('frame', 'told')).toMatchObject({ step: true, via: null, rect: null })
    expect(r.html('frame')).not.toMatch(/<iframe/)
    expect(r.edge('shop', 'tab')).toMatchObject({ via: 'click', label: 'In a new tab' })
    expect(r.edge('shop', 'second')).toMatchObject({ via: 'click', label: 'Second' })
    expect(r.edge('mine', 'theirs')).toBeUndefined()
    expect(r.edge('mine', 'mine-2')).toMatchObject({ via: 'click', label: 'Start' })
    expect(r.edge('theirs', 'theirs-2')).toMatchObject({ via: 'click', label: 'Seven' })
    expect(r.atlas.screens.find((s) => s.screen === 'theirs')?.actor).toBe('host')
    expect(r.edge('door', 'in')).toMatchObject({ via: 'click', label: 'Go in' })
  })
})

describe('the picture and the frozen page', () => {
  test('a bar fixed to the lower edge is at the end of a long picture, and back afterwards', async () => {
    /** @type {string | null} */
    let style = ''
    const r = await run({ journeys: [journey('bar', async ({ page, go, shot }) => {
      await go('/bar')
      const was = await page.locator('#bar').getAttribute('style')
      await shot('bar', 'Bar')
      style = await page.locator('#bar').getAttribute('style')
      expect(style).toBe(was)
      await shot('window', 'Window', { fold: true })
    })] })
    expect(r.failed).toEqual([])
    const h = r.atlas.screens[0].size.h
    const menu = (/** @type {string} */ id) => r.spots(id).find((s) => s.label === 'Menu')
    expect(h).toBeGreaterThan(2000)
    expect(menu('bar')?.y).toBeGreaterThan(h - 60)
    expect(menu('bar')?.x).toBeCloseTo(menu('window')?.x ?? 0, -1)
    expect(menu('window')?.y).toBeLessThan(700)
    expect(r.html('bar')).not.toContain('calc(')
    // The picture itself, not only the box: red at the end, none where the window ended.
    const { chromium } = await import('playwright')
    const browser = await chromium.launch()
    const page = await browser.newPage()
    const red = await page.evaluate(async (src) => {
      const i = await createImageBitmap(await (await fetch(src)).blob())
      const g = /** @type {any} */ (new OffscreenCanvas(i.width, i.height).getContext('2d'))
      g.drawImage(i, 0, 0)
      const at = (/** @type {number} */ y) => g.getImageData(i.width / 2 + 300, y, 1, 1).data[0] - g.getImageData(i.width / 2 + 300, y, 1, 1).data[1]
      return [at(i.height - 50), at(1400 - 50)]
    }, `data:image/webp;base64,${readFileSync(join(r.out, 'screens/bar--desktop/shot.webp')).toString('base64')}`)
    await browser.close()
    expect(red[0]).toBeGreaterThan(200)
    expect(red[1]).toBeLessThan(50)
  })

  test('a whole page is taken from its top, wherever a click has scrolled to, and nothing glides', async () => {
    const at = { glide: 0, rect: 0, side: 0, still: 0 }
    const r = await run({ journeys: [journey('top', async ({ page, go, shot }) => {
      await go('/bar')
      at.glide = await page.evaluate(() => {
        document.body.insertAdjacentHTML('afterbegin', '<a href="/" style="position:sticky;top:0;display:block">Sticks</a>')
        scrollTo({ top: 900, behavior: 'smooth' })
        return scrollY
      })
      // A DOMRect has no members of its own.
      ;[at.rect, at.side] = await page.evaluate(() => {
        const rect = new DOMRect(0, 500, 10, 10)
        scrollTo(rect)
        const y = scrollY
        scrollTo({ left: 0 })
        const same = scrollY
        scrollTo(0, 900)
        return [y, same]
      })
      await shot('stands', 'Stands', { still: true })
      at.still = await page.evaluate(() => scrollY)
      await shot('top', 'Top')
    })] })
    expect(r.failed).toEqual([])
    expect(at).toEqual({ glide: 900, rect: 500, side: 500, still: 900 })
    expect(r.spots('top').find((s) => s.label === 'Sticks')?.y).toBeLessThan(10)
  })

  test('a sheet that only hides the rest from screen readers is a dialog, a hint beside the page is none', async () => {
    const at = (/** @type {string} */ id, /** @type {string} */ path) => ({ id, title: id, area: 'main', group: 'G', path })
    const r = await run({ screens: [at('open', '/sheet?open'), at('shut', '/sheet')] })
    expect(r.spots('open').map((s) => s.label)).toEqual(['Close'])
    expect(r.spots('shut').map((s) => s.label)).toEqual(['Behind', 'Far behind', 'Got it'])
    expect(r.atlas.screens.map((s) => s.state)).toEqual(['dialog', undefined])
  })

  test('boxes end where a panel cuts them', async () => {
    const r = await run({ screens: [{ id: 'panel', title: 'Panel', area: 'main', group: 'G', path: '/panel' }] })
    const spots = Object.fromEntries(r.spots('panel').map((s) => [s.label, s]))
    expect(Object.keys(spots).sort()).toEqual(['Cut', 'Escapes', 'Middle'])
    expect(spots.Middle.w).toBe(100)
    expect(spots.Cut.w).toBe(60)
    expect(spots.Escapes).toMatchObject({ x: 500, y: 300 })
  })

  test('the window grows for a panel, shrinks again, and a fold picture is where the page was scrolled to', async () => {
    const r = await run({
      journeys: [
        journey('shell', async ({ page, go, shot }) => {
          await go('/shell')
          await shot('shell', 'Shell')
          if (page.viewportSize()?.height !== 700) throw new Error('the window stayed large')
          await shot('cut', 'Cut', { maxHeight: 1000 })
          await go('/dialog')
          await page.evaluate(() => scrollTo(0, 5000))
          await shot('end', 'End', { fold: true })
        }),
      ],
    })
    expect(r.failed).toEqual([])
    const by = Object.fromEntries(r.atlas.screens.map((s) => [s.screen, s]))
    expect(by.shell).toMatchObject({ size: { w: 1000, h: 2030 }, clipped: false })
    expect(r.spots('shell')).toMatchObject([{ label: 'Last', y: 2000, h: 30 }])
    expect(by.cut).toMatchObject({ size: { w: 1000, h: 1000 }, clipped: true })
    expect(r.spots('cut')).toEqual([])
    expect(by.end.size.h).toBe(700)
    const far = r.spots('end')
    expect(far.map((s) => s.label)).toEqual(['Far below'])
    expect(far[0].y).toBeGreaterThan(500)
    expect(far[0].y).toBeLessThan(700)
  })

  test('typed values, pictures and style sheets, and no script', async () => {
    const r = await run({
      screens: [
        { id: 'state', title: 'State', area: 'main', group: 'G', path: '/state', setup: async (/** @type {any} */ { page }) => {
          await page.locator('#t').fill('typed "it"')
          await page.locator('#c').check()
          await page.locator('#p').fill('secret')
        } },
        { id: 'home', title: 'Home', area: 'main', group: 'G', path: '/' },
      ],
    })
    const html = r.html('state')
    expect(html).toContain('typed &quot;it&quot;')
    expect(html).toMatch(/id="c"[^>]*checked/)
    expect(html).not.toMatch(/secret|<script|onclick|javascript:/)
    expect(html).toContain('asset:text')
    expect(html.match(/<img [^>]*src="..\/..\/assets\/[0-9a-f]{16}\.(png|svg)"/g)).toHaveLength(2)
    const css = /assets\/([0-9a-f]{16}\.css)/.exec(r.html('home'))?.[1] ?? ''
    expect(html).toContain(css)
    const sheet = readFileSync(join(r.out, 'assets', css), 'utf8')
    expect(sheet).toMatch(/@import url\("[0-9a-f]{16}\.css"\)/)
    expect(sheet).toMatch(/\.flag-de\{background:url\("[0-9a-f]{16}\.svg"\)/)
    expect(sheet).toMatch(/\.flag-fr\{background:url\("data:,"\)/)
    expect(app.asked).not.toContain('/flags/fr.svg')
    // Freezing must not make the live page ask for the marks that stand in for addresses.
    expect(app.asked.filter((/** @type {string} */ p) => p.includes('atlasref'))).toEqual([])
    expect(readFileSync(join(r.out, 'screens/home--desktop/shot.webp')).subarray(8, 12).toString()).toBe('WEBP')
    expect(existsSync(join(r.out, 'screens/home--desktop/shot.png'))).toBe(false)
  })

  test('an app that polls costs no waiting, one that never rests one share of it', async () => {
    const took = /** @type {Record<string, number>} */ ({})
    const timed = (/** @type {string} */ id) => journey(id, async ({ go, shot }) => {
      await go(`/${id}`)
      for (const n of id === 'restless' ? [1] : [1, 2]) {
        const t0 = Date.now()
        await shot(`${id}-${n}`, id)
        took[`${id}-${n}`] = Date.now() - t0
      }
    })
    const r = await run({ journeys: ['tick-page', 'restless', 'hanging'].map(timed) })
    const quick = await run({ ignoreRequests: ['/hang', /^\/tick$/], journeys: ['restless', 'hanging'].map((id) => ({ ...timed(id), id: `${id}-q` })) })
    expect([...r.failed, ...quick.failed]).toEqual([])
    const notes = Object.fromEntries(r.atlas.screens.map((s) => [s.screen, s.notes]))
    expect(notes).toEqual({
      'tick-page-1': [], 'tick-page-2': [],
      // On a busy machine one of its requests may be on its way just then.
      'restless-1': [expect.stringMatching(/^(never quiet|still loading): \/tick$/)],
      'hanging-1': ['still loading: /hang'], 'hanging-2': ['still loading: /hang'],
    })
    expect(took['tick-page-1']).toBeLessThan(6000)
    expect(quick.atlas.screens.flatMap((s) => s.notes)).toEqual([])
    for (const t of Object.values(took)) expect(t).toBeLessThan(13_000)
    expect(took['hanging-2']).toBeLessThan(6000)
  })

  test('live connections, made-up answers, a running clock, the dark theme, notes, the audit', async () => {
    const r = await run({
      audit: true, clock: '2031-05-05T10:00:00Z', stubs: { '**/api/thing': { name: 'Made up' } }, expectedFailures: [/^\/fine$/],
      screens: [
        { id: 'live', title: 'Live', area: 'main', group: 'G', path: '/live' },
        { id: 'api', title: 'Api', area: 'main', group: 'G', path: '/api-page', theme: 'dark' },
        { id: 'gone', title: 'Gone', area: 'main', group: 'G', path: '/gone' },
        { id: 'fine', title: 'Fine', area: 'main', group: 'G', path: '/fine' },
      ],
      journeys: [journey('clock', async ({ page, go, shot }) => {
        await go('/welcome')
        const a = await page.evaluate(() => Date.now())
        await page.waitForTimeout(300)
        const b = await page.evaluate(() => Date.now())
        if (!(b - a >= 200 && b - a < 5000)) throw new Error(`the clock went ${b - a} ms`)
        await shot('clock', 'Clock')
      })],
    })
    expect(r.failed).toEqual([])
    const by = Object.fromEntries(r.atlas.screens.map((s) => [s.screen, s]))
    expect(by.live.notes).toEqual([])
    expect(r.html('live')).toContain('>7<')
    expect(r.html('api')).toContain('Made up 2031')
    expect(by.api.theme).toBe('dark')
    // The reader's own preference decides nothing: the dark rules of the sheet are simply on, or off.
    const more = (/** @type {string} */ id) => {
      const css = (/** @type {string} */ name) => readFileSync(join(r.out, 'assets', name), 'utf8')
      const first = /assets\/([0-9a-f]{16}\.css)/.exec(r.html(id))?.[1] ?? ''
      return css(/@import url\("(.+?)"\)/.exec(css(first))?.[1] ?? '')
    }
    expect(more('api')).toContain('@media (min-width:0){body{background:#111')
    expect(more('live')).toContain('@media (max-width:0){body{background:#111')
    expect(by.gone.notes).toEqual(['404 GET /gone'])
    expect(by.fine.notes).toEqual([])
    expect(by.live.checks?.headings).toEqual(['H1 Live'])
    expect(by.live.journey).toBe(null)
  })
})

describe('what always differs', () => {
  const screens = (/** @type {string[]} */ ...ids) => ids.map((id) => ({ id, title: id, area: 'main', group: 'G', path: `/${id}` }))
  const twice = async (/** @type {any} */ o) => {
    const [a, b] = [await run(o), await run(o)]
    return { a, b, diff: await compare(a.out, b.out) }
  }

  test('a screen that differs only there is the same, and the comparison says so', async () => {
    const { a, b, diff } = await twice({ screens: screens('stamp', 'shop'), locale: 'en-US' })
    expect(a.html('stamp')).not.toBe(b.html('stamp'))
    expect(diff.screens).toEqual([
      { id: 'stamp--desktop', state: 'same', changed: 0, ignored: 3 },
      { id: 'shop--desktop', state: 'same', changed: 0 },
    ])
    const [stamp, shop] = a.atlas.screens
    expect(stamp.varies).toHaveLength(3)
    for (const r of stamp.varies ?? []) {
      expect(Object.values(r).every(Number.isInteger)).toBe(true)
      expect(r.x >= 0 && r.y > 0 && r.x + r.w <= stamp.size.w && r.y + r.h <= stamp.size.h).toBe(true)
    }
    expect('varies' in shop).toBe(false)
  })

  test('the config names more, or switches all of it off; a selector that is none stops nothing', async () => {
    const own = await twice({ screens: screens('names'), varies: ['.guest-name', 'p[[', '.nobody'] })
    expect(own.diff.screens).toEqual([{ id: 'names--desktop', state: 'same', changed: 0, ignored: 1 }])
    expect(own.a.lines.filter((l) => l.includes('varies'))).toEqual([
      '! varies: the browser does not understand the selector p[[, so it is left out', '! varies: covers nothing on any screen: .nobody',
    ])
    const off = await twice({ screens: screens('stamp'), varies: false })
    expect(off.a.atlas.screens[0].varies).toBeUndefined()
    expect(off.diff.screens[0]).toMatchObject({ state: 'changed' })
    await expect(run({ screens: screens('names'), varies: '.guest-name' })).rejects.toThrow(/varies is a list of selectors/)
  })

  test('under a bar that was moved to the end of a long picture there is no box', async () => {
    const r = await run({
      journeys: [journey('bar', async ({ page, go, shot }) => {
        await go('/bar')
        // The bar is 400 wide, in the middle of 1000.
        await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div style="position:relative;height:50px;margin:0 -8px -8px"><i style="position:absolute;top:15px;left:480px">12:47</i><i style="position:absolute;top:15px;left:800px">13:13</i></div>'))
        await shot('bar', 'Bar')
      })],
    })
    const [bar] = r.atlas.screens
    expect(bar.varies?.map((v) => v.x)).toEqual([798])
    expect(bar.varies?.[0].y).toBeGreaterThan(2000)
  })

  test('says so when there are more places than an atlas keeps', async () => {
    const r = await run({
      journeys: [journey('many', async ({ page, go, shot }) => {
        await go('/welcome')
        await page.evaluate(() => {
          document.body.innerHTML = Array.from({ length: 2100 }, (_, i) => `<i style="position:absolute;font:9px monospace;left:${(i % 20) * 48}px;top:${Math.floor(i / 20) * 60}px">12:47</i>`).join('')
        })
        await shot('many', 'Many')
      })],
    })
    expect(r.atlas.screens[0].varies).toHaveLength(2000)
    expect(r.lines.filter((l) => l.includes('many--desktop'))).toEqual([expect.stringMatching(/^! many--desktop: 2100 places differ .* Below y 5998 /)])
  })

  test('in a picture of the window alone, the boxes are the window’s', async () => {
    const r = await run({
      journeys: [journey('fold', async ({ page, go, shot }) => {
        await go('/dialog')
        await page.evaluate(() => {
          document.body.insertAdjacentHTML('beforeend', '<p id="t" style="margin:0">12:47</p>')
          scrollTo(0, 99999)
        })
        await shot('low', 'Low', { fold: true })
      })],
    })
    const [low] = r.atlas.screens
    expect(low.varies).toHaveLength(1)
    expect(low.varies?.[0].y).toBeGreaterThan(600)
    expect(low.varies?.[0].y).toBeLessThan(700)
  })
})

describe('what stays', () => {
  const shop = journey('shop', async ({ page, go, shot }) => {
    await go('/')
    await shot('home', 'Home')
    await page.getByRole('link', { name: 'Shop' }).click()
    await shot('shop', 'Shop')
  })
  const client = journey('client', async ({ page, go, shot }) => {
    await go('/app')
    await shot('start', 'Start')
    await page.getByRole('button', { name: 'Start' }).click()
    await shot('list', 'List')
  })

  test('a link that names the whole address keeps no port', async () => {
    const r = await run({ journeys: [journey('whole', async ({ page, go, shot }) => {
      await go('/shop')
      await shot('shop', 'Shop')
      await go('/welcome')
      await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', `<a href="${location.origin}/shop?a=1#b">Whole</a>`))
      await shot('welcome', 'Welcome')
    })] })
    expect(r.spots('welcome').find((s) => s.label === 'Whole')).toMatchObject({ href: '/shop?a=1#b', to: 'shop--desktop' })
  })

  test('a screen two journeys pass belongs to the first in the config, whoever is faster', async () => {
    const pass = (/** @type {string} */ id, /** @type {number} */ late) => journey(id, async ({ page, go, shot }) => {
      await go('/shop')
      await page.waitForTimeout(late)
      await shot('shop', `Shop of ${id}`)
    })
    const journeys = [pass('slow', 2500), pass('fast', 0)]
    const first = await run({ journeys })
    expect(first.atlas.screens.map((s) => [s.journey, s.title])).toEqual([['slow', 'Shop of slow']])
    // Not by a filtered run of the other one either.
    const again = await run({ journeys }, { out: first.out, only: ['fast'] })
    expect(again.atlas.screens.map((s) => [s.journey, s.title])).toEqual([['slow', 'Shop of slow']])
  })

  test('says which steps have no button, which stories no way, and what was cut', async () => {
    const r = await run({
      maxHeight: 1000, stories: [{ id: 's', title: 'S', device: 'desktop', steps: ['search', 'bar'] }],
      journeys: [journey('lost', async ({ page, go, shot }) => {
        await go('/search')
        await shot('search', 'Search')
        await page.getByLabel('Words').click()
        await page.evaluate(() => { location.href = '/results' })
        await page.waitForURL('**/results')
        await shot('results', 'Results')
        await page.evaluate(() => { document.body.append('More') })
        await shot('more', 'More')
        await go('/bar')
        await shot('bar', 'Bar')
      })],
    })
    const said = r.lines.join('\n')
    expect(said).toMatch(/! lost: no button for search--desktop → results--desktop\. Pressed last.*no button or link/)
    expect(said).toContain('! lost: no button for results--desktop → more--desktop. Nothing was pressed in between')
    expect(said).not.toContain('→ bar--desktop.')
    expect(said).toContain('! story s: nothing leads from search--desktop to bar--desktop')
    expect(said).toContain('(1000) and cut off: bar--desktop')
  })

  test('a filtered run keeps the other screens, their doors and steps', async () => {
    const first = await run({ journeys: [shop, client], stories: [{ id: 's', title: 'S', device: 'desktop', steps: ['home', 'shop', 'never'] }] })
    expect(first.atlas.stories[0].steps).toEqual(['home--desktop', 'shop--desktop'])
    expect(first.lines.join('\n')).toContain('never--desktop not in the atlas')
    const { out } = first
    // By a screen's id, although the journey is called something else.
    const second = await run({ journeys: [shop, client] }, { out, only: ['list'] })
    expect(second.fresh).toBe(2)
    expect(second.atlas.screens.map((s) => s.id)).toEqual(first.atlas.screens.map((s) => s.id))
    expect(second.atlas.edges).toEqual(first.atlas.edges)
    expect(second.atlas.stories).toEqual(first.atlas.stories)
    expect(second.spots('home')).toEqual(first.spots('home'))
    expect(second.atlas.capturedAt > first.atlas.capturedAt).toBe(true)

    // An imported atlas has no steps.json: what the edges say has to do.
    rmSync(join(out, 'steps.json'))
    const third = await run({ journeys: [shop, client] }, { out, only: ['client'] })
    expect(third.atlas.edges).toEqual(first.atlas.edges)

    // A full run forgets what the config no longer has, files included.
    const last = await run({ journeys: [client] }, { out })
    expect(last.atlas.screens.map((s) => s.screen)).toEqual(['start', 'list'])
    expect(readdirSync(join(out, 'screens')).sort()).toEqual(['list--desktop', 'start--desktop'])
    await expect(run({ journeys: [shop, client] }, { out, only: ['nonsense'] })).rejects.toThrow(/Nothing matches nonsense/)
  })

  test('a journey that breaks off is reported, and its first screens stay', async () => {
    const r = await run({
      timeout: 1500,
      journeys: [
        journey('breaks', async ({ page, go, shot }) => {
          await go('/')
          await shot('home', 'Home')
          await page.getByRole('link', { name: 'Shop' }).click()
          await shot('shop', 'Shop')
          await page.getByRole('button', { name: 'Not there' }).click()
          await shot('never', 'Never')
        }),
      ],
    })
    expect(r.failed).toMatchObject([{ journey: 'breaks', device: 'desktop', error: expect.stringContaining('Timeout') }])
    expect(r.atlas.failed).toEqual(r.failed)
    expect(r.atlas.screens.map((s) => s.screen)).toEqual(['home', 'shop'])
    expect(r.edge('home', 'shop')).toMatchObject({ via: 'click' })
    expect(readdirSync(join(r.out, 'failed'))).toEqual(['breaks--desktop.png'])
  })

  test('in a full run too, a journey that breaks off loses no screens', async () => {
    let broken = false
    const buy = journey('buy', async ({ page, go, shot }) => {
      await go('/')
      await shot('home', 'Home')
      if (broken) throw new Error('broke off')
      await page.getByRole('link', { name: 'Shop' }).click()
      await shot('shop', 'Shop')
    })
    const stories = [{ id: 's', title: 'S', device: 'desktop', steps: ['home', 'shop'] }]
    const first = await run({ journeys: [buy, client], stories })
    const was = folder()
    cpSync(first.out, was, { recursive: true })
    broken = true
    const second = await run({ journeys: [buy, { ...client, run: async (/** @type {any} */ { go, shot }) => { await go('/app'); await shot('start', 'Start') } }], stories }, { out: first.out })
    // 'list' is gone: its journey went through without it.
    expect(second.atlas.screens.map((s) => s.screen)).toEqual(['home', 'shop', 'start'])
    expect(second.lines.join('\n')).toContain('1 screens of journeys that broke off')
    expect(second.atlas.stories[0].steps).toEqual(['home--desktop', 'shop--desktop'])
    expect(second.edge('home', 'shop')).toMatchObject({ via: 'click', step: true })
    expect(existsSync(join(second.out, 'screens/shop--desktop/shot.webp'))).toBe(true)
    const diff = await compare(was, second.out)
    expect(diff.screens.map((s) => [s.id, s.state])).toEqual([['start--desktop', 'same'], ['list--desktop', 'removed']])
    expect(diff.unknown).toEqual(['home--desktop', 'shop--desktop'])
    // Into an empty folder there is nothing to keep, and still nothing was removed.
    const fresh = await run({ journeys: [buy, client] })
    expect((await compare(was, fresh.out)).unknown).toEqual(['home--desktop', 'shop--desktop'])
    expect((await compare(fresh.out, was)).screens.map((s) => s.state)).toEqual(['same', 'same', 'same'])
  })

  test('ids that differ only in upper and lower case are refused; a renamed one keeps its folder', async () => {
    const two = (/** @type {string[]} */ ids) => journey('j', async ({ go, shot }) => {
      await go('/shop')
      for (const id of ids) await shot(id, id)
    })
    const r = await run({ journeys: [two(['Project', 'project'])] })
    expect(r.failed[0].error).toMatch(/shot project: there is Project already/)
    const { out } = await run({ journeys: [two(['Shop'])] })
    const last = await run({ journeys: [two(['shop'])] }, { out })
    expect(last.html('shop')).toContain('Shop')
    const screens = ['A', 'a'].map((id) => ({ id, title: id, area: 'main', group: 'G', path: '/' }))
    await expect(capture(config({ screens }), { out: folder(), log: () => {} })).rejects.toThrow(/screen a: only upper and lower case tell it from A/)
  })

  test('a page that answers with an error is named, unless it is meant to', async () => {
    const screens = [{ id: 'lost', title: 'Lost', area: 'main', group: 'G', path: '/no-such-page' }, { id: 'home', title: 'Home', area: 'main', group: 'G', path: '/' }]
    expect((await run({ screens })).lines).toContainEqual(expect.stringMatching(/^! lost--desktop: the page answered 404 at \/no-such-page/))
    expect((await run({ screens, expectedFailures: ['/no-such-page'] })).lines.join()).not.toMatch(/the page answered/)
  })

  test('a server that ends in the middle is said, and nobody waits for the rest', async () => {
    const out = folder()
    const file = join(tmp, 'dies.mjs')
    writeFileSync(file, `import { createServer } from 'node:http'
      createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end('<h1>Hello</h1>'); if (q.url === '/die') setTimeout(() => { console.error('database connection lost'); process.exit(3) }, 50) }).listen(process.env.PORT, '127.0.0.1')`)
    const r = await run({
      base: undefined, workers: 1,
      start: async (/** @type {any} */ { freePort, startServer }) => {
        const port = await freePort()
        await startServer(`node "${file}"`, { url: `http://127.0.0.1:${port}/`, env: { PORT: String(port) } })
        return `http://127.0.0.1:${port}`
      },
      journeys: [
        journey('first', async ({ go, shot }) => (await go('/'), await shot('one', 'One'), await go('/die'), await new Promise((f) => setTimeout(f, 1500)))),
        journey('second', async ({ go, shot }) => (await go('/'), await shot('two', 'Two'))),
        journey('third', async ({ go, shot }) => (await go('/'), await shot('three', 'Three'))),
      ],
    }, { out, workers: undefined })
    expect(r.lines.join('\n')).toMatch(/✗ The server stopped \(exit 3\)[\s\S]*database connection lost/)
    expect(r.failed.map((f) => [f.journey, f.error])).toEqual([['second', 'The server stopped (exit 3)'], ['third', 'The server stopped (exit 3)']])
  })

  test('a folder with something else in it is left alone', async () => {
    const out = folder()
    mkdirSync(join(out, '.next'), { recursive: true })
    writeFileSync(join(out, '.next/BUILD_ID'), 'x')
    const screens = [{ id: 'home', title: 'Home', area: 'main', group: 'G', path: '/' }]
    await expect(run({ screens }, { out })).rejects.toThrow(/is no atlas and has other files in it \(\.next\)/)
    expect(readFileSync(join(out, '.next/BUILD_ID'), 'utf8')).toBe('x')
  })

  test('what stands in a password or a hidden field is not kept', async () => {
    const page = '<main><h1>Sign in</h1><input type="password" value="PASS-1"><input type="hidden" name="csrf" value="TOKEN-1"><label><input type="checkbox" role="switch"> Dark theme</label></main>'
    const r = await run({ audit: true, stubs: { '**/': { status: 200, body: page, contentType: 'text/html' } }, screens: [{ id: 'home', title: 'Home', area: 'main', group: 'G', path: '/' }] })
    expect(r.atlas.screens[0].checks?.violations.length).toBeGreaterThan(0)
    expect(readFileSync(join(r.out, 'atlas.json'), 'utf8') + r.html('home')).not.toMatch(/PASS-1|TOKEN-1/)
    expect(r.spots('home').map((s) => s.label)).toEqual(['Dark theme'])
  })

  test('a crashed page is tried again and never kept', async () => {
    const screen = (/** @type {string} */ id) => ({ id, title: id, area: 'main', group: 'G', path: `/${id}` })
    const r = await run({ broken: '.crash', screens: [screen('shaky'), screen('always-broken')] })
    expect(r.atlas.screens.map((s) => s.screen)).toEqual(['shaky'])
    expect(r.html('shaky')).toContain('Fine now')
    expect(r.failed).toMatchObject([{ journey: 'always-broken' }])
  })

  test('stopped halfway, or with nothing captured, the earlier atlas is untouched', async () => {
    const { out } = await run({ journeys: [shop] })
    const copy = folder()
    cpSync(out, copy, { recursive: true })
    const stop = new AbortController()
    const slow = journey('slow', async ({ page, go, shot }) => {
      await go('/welcome')
      await shot('home', 'Home, but another')
      stop.abort()
      await page.waitForTimeout(20_000)
    })
    let stopped = false
    await expect(run({ journeys: [slow], stop: () => { stopped = true } }, { out, signal: stop.signal })).rejects.toThrow(/Stopped/)
    expect(stopped).toBe(true)
    const nothing = journey('nothing', async () => { throw new Error('no') })
    await expect(run({ journeys: [nothing] }, { out })).rejects.toThrow(/nothing was written/)
    const files = readdirSync(copy, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(copy.length))
    expect(readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())).toHaveLength(files.length)
    for (const f of files) expect(readFileSync(join(out, f)).equals(readFileSync(join(copy, f))), f).toBe(true)
  })

  test('stopped while it starts, or while it puts everything together', async () => {
    const { out } = await run({ journeys: [shop] })
    const was = readFileSync(join(out, 'atlas.json'), 'utf8')
    const early = new AbortController()
    const t0 = Date.now()
    setTimeout(() => early.abort(), 300)
    await expect(run({ journeys: [client], base: undefined, start: (/** @type {any} */ { startServer }) => startServer('node -e "setInterval(()=>{},1000)"', { url: 'http://127.0.0.1:9/' }) }, { out, signal: early.signal })).rejects.toThrow(/Stopped/)
    expect(Date.now() - t0).toBeLessThan(4000)
    const late = new AbortController()
    // The last journey is through; what follows are the small pictures.
    await expect(run({ journeys: [client] }, { out, signal: late.signal, log: (/** @type {string} */ l) => l.startsWith('✓') && setTimeout(() => late.abort(), 50) })).rejects.toThrow(/Stopped/)
    expect(readFileSync(join(out, 'atlas.json'), 'utf8')).toBe(was)
    expect(existsSync(join(out, '.atlas-next'))).toBe(false)
  })

  test('two captures do not share a folder; what a killed one left behind is no obstacle', async () => {
    const out = folder()
    mkdirSync(join(out, '.atlas-next/screens/half'), { recursive: true })
    writeFileSync(join(out, '.atlas-next/pid'), String(process.pid))
    await expect(run({ journeys: [shop] }, { out })).rejects.toThrow(/Another capture/)
    writeFileSync(join(out, '.atlas-next/pid'), '999999999')
    const r = await run({ journeys: [shop] }, { out })
    expect(readdirSync(join(r.out, 'screens')).sort()).toEqual(['home--desktop', 'shop--desktop'])
  })

  test('a config that does not hold together says everything at once', async () => {
    const bad = config({ journeys: [journey('../x', null, { area: 'nowhere', actor: 'nobody', on: ['watch'] })] })
    await expect(capture(bad, { out: folder(), log: () => {} })).rejects.toThrow(/an id is letters[\s\S]*no area nowhere[\s\S]*no actor nobody[\s\S]*no device watch[\s\S]*run\(\) is missing/)
    const lines = /** @type {string[]} */ ([])
    const story = config({ screens: [{ id: 'a', title: 'A', area: 'main', path: '/' }], stories: [{ id: 's', name: 'S', screens: ['a'] }], findings: {} })
    await expect(capture(story, { out: folder(), log: (l) => lines.push(l) })).rejects.toThrow(/story s: steps is a list of screen ids[\s\S]*findings is a list/)
    expect(lines).toContain('! story s: the engine does not know name, screens')
  })
})
