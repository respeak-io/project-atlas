/** The built viewer in a browser, inside a page that shows it as an app would. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { compare } from '../src/compare.mjs'
import { problems } from '../src/format.mjs'
import { serve } from '../src/serve.mjs'

/** @type {import('playwright').Browser} */
let browser
/** @type {string} */
let tmp
/** @type {Awaited<ReturnType<typeof serve>>} */
let files
/** @type {any[]} The atlases, as written. */
let atlases

const IDS = ['one', 'two', 'three', 'four', 'five', 'six']
beforeAll(async () => {
  browser = await chromium.launch()
  tmp = mkdtempSync(join(tmpdir(), 'atlas-viewer-'))
  await build({ root: fileURLToPath(new URL('../viewer', import.meta.url)), logLevel: 'silent', build: { outDir: join(tmp, 'viewer'), emptyOutDir: true } })
  // Beside the viewer: only there does the server let a page run scripts.
  mkdirSync(join(tmp, 'viewer/host'))
  writeFileSync(join(tmp, 'viewer/host/index.html'), `<!doctype html><body style="margin:0"><script>
    const said = [], q = new URLSearchParams(location.search)
    const look = { atlas: 1, type: 'look', theme: 'dark', tokens: { ground: '#0b0a10', panel: '#16141d', field: '#1b1824', faint: '#736d84', ink: '#efecf5', route: 'url(//x)' } }
    addEventListener('message', (e) => {
      said.push(e.data)
      if (e.data.type === 'listening' && q.get('mute') !== '1') e.source.postMessage(look, '*')
    })
    document.body.innerHTML = '<iframe width="' + q.get('w') + '" height="700" style="border:0" src="' + q.get('src') + '"></iframe>'</script>`)
  const page = await browser.newPage()
  // Screens one and two change; two only where its box is. The rest stays the same.
  const draw = (/** @type {string} */ id, /** @type {boolean} */ later) => page.evaluate(async ([id, later]) => {
    const c = new OffscreenCanvas(400, 800)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
    g.fillStyle = 'white'
    g.fillRect(0, 0, 400, 800)
    g.fillStyle = 'navy'
    g.fillRect(40, 40 + String(id).length * 20, 200, 30)
    if (later && id === 'one') g.fillRect(100, 500, 200, 100)
    if (later && id === 'two') g.fillRect(40, 600, 60, 40)
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]
  }, /** @type {const} */ ([id, later]))
  atlases = await Promise.all([false, true].map(async (later) => {
    const dir = join(tmp, later ? 'atlas' : 'before')
    const screens = []
    for (const id of IDS) {
      const at = `screens/${id}--phone`
      mkdirSync(join(dir, at), { recursive: true })
      for (const f of ['shot.png', 'thumb.png']) writeFileSync(join(dir, at, f), Buffer.from(await draw(id, later)))
      writeFileSync(join(dir, at, 'spots.json'), '[]')
      screens.push({
        id: `${id}--phone`, screen: id, device: 'phone', theme: 'light', area: 'main', group: 'G', title: `Screen ${id}`, actor: null, locale: 'en', path: `/${id}`, journey: null, n: 0,
        size: { w: 200, h: 400 }, clipped: false, shot: `${at}/shot.png`, thumb: `${at}/thumb.png`, page: null, spots: `${at}/spots.json`, checks: null, notes: [],
        ...(id === 'two' ? { varies: [{ x: 18, y: 298, w: 34, h: 24 }] } : {}),
      })
    }
    const edges = IDS.slice(1).map((id) => ({ from: 'one--phone', to: `${id}--phone`, via: 'link', step: false, label: id, rect: { x: 1, y: 1, w: 50, h: 20 }, count: 1, global: true }))
    const atlas = {
      format: 'atlas/2', product: 'Fixture', locale: 'en', capturedAt: later ? '2026-12-24T12:00:00Z' : '2026-12-23T12:00:00Z', commit: 'abc', branch: 'main',
      devices: { phone: { label: 'Phone', width: 200, height: 400, touch: true } }, areas: [{ id: 'main', name: 'Main', blurb: '' }], actors: {}, screens, edges, stories: [], findings: [], failed: [],
    }
    expect(problems(atlas)).toEqual([])
    writeFileSync(join(dir, 'atlas.json'), JSON.stringify(atlas))
    return atlas
  }))
  await page.close()
  files = await serve({ '/': join(tmp, 'viewer'), '/atlas/': join(tmp, 'atlas'), '/before/': join(tmp, 'before') })
})
afterAll(async () => {
  await files?.close()
  await browser?.close()
  rmSync(tmp, { recursive: true, force: true })
})

/**
 * @param {string} hash
 * @param {{ width?: number, mute?: boolean, src?: string, json?: Record<string, (n: number) => any>, before?: (page: import('playwright').Page) => Promise<unknown> }} [o]
 *   `json`: other content for a file, by how often it was asked for before
 */
async function open(hash, { width = 1200, mute = false, src = '/?atlas=atlas/&before=before/&host=1', json = {}, before } = {}) {
  const page = await browser.newPage({ viewport: { width: 1300, height: 760 } })
  /** @type {string[]} */
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  for (const [file, of] of Object.entries(json)) {
    let n = 0
    await page.route(`**${file}`, (r) => {
      const got = of(n++)
      return got === undefined ? r.continue() : r.fulfill({ json: got })
    })
  }
  await before?.(page)
  await page.goto(`${files.url}/host/?w=${width}${mute ? '&mute=1' : ''}&src=${encodeURIComponent(src + hash)}`)
  const view = page.frameLocator('iframe')
  const said = (/** @type {string} */ type) => page.evaluate((t) => /** @type {any} */ (window).eval('said').filter((/** @type {any} */ m) => m.type === t), type)
  await expect.poll(async () => (await said('ready')).length, { timeout: 5000 }).toBe(1)
  const frame = /** @type {import('playwright').Frame} */ (page.frames().find((f) => f !== page.mainFrame()))
  return {
    page, view, errors, said, frame,
    /** What the host says. */
    say: (/** @type {object} */ m) => page.evaluate((m) => document.querySelector('iframe')?.contentWindow?.postMessage({ atlas: 1, ...m }, '*'), m),
    keys: async () => (await said('key')).map((/** @type {any} */ m) => `${m.ctrlKey ? 'ctrl+' : ''}${m.altKey ? 'alt+' : ''}${m.key}`),
    hash: () => frame.evaluate(() => location.hash),
    focus: () => frame.evaluate(() => document.activeElement?.className),
    state: async () => (await said('state')).at(-1),
  }
}
const SUMS = '.ch-sums'

describe('keys, inside another app', () => {
  test('Escape goes back to the list, also after the slider was used, then to the map, and only then to the host', async () => {
    const { page, view, keys, hash, focus } = await open('#changes', { width: 700 })
    await view.locator('.ch-item').first().click()
    await view.locator('.ch-does [data-id=slide]').click()
    await view.locator('.ch-win').click()
    expect(await focus()).toBe('ch-cut')
    await page.keyboard.press('Escape')
    await expect.poll(hash).toBe('#changes')
    await page.keyboard.press('Escape')
    await expect.poll(hash).toBe('#map')
    // Once too often is not meant for the host, which would close its tab with it.
    await page.keyboard.press('Escape')
    await page.waitForTimeout(900)
    expect(await keys()).toEqual([])
    await page.keyboard.press('Escape')
    await expect.poll(keys).toEqual(['Escape'])
    await page.close()
  })

  test('a key that is held does it once: Escape, Enter and Space', async () => {
    const { page, keys, hash, focus } = await open('#stories', { json: { '/atlas/atlas.json': () => ({ ...atlases[1], stories: [{ id: 'first', title: 'The first', who: '', goal: '', device: 'phone', draft: false, steps: ['one--phone', 'two--phone'] }] }) } })
    await expect.poll(focus).toBeDefined()
    await page.locator('iframe').focus()
    await page.keyboard.down('Enter')
    await expect.poll(hash).toBe('#screens?at=one--phone')
    for (let i = 0; i < 4; i++) await page.keyboard.down('Enter')
    await page.waitForTimeout(500)
    expect(await hash()).toBe('#screens?at=one--phone')
    await page.keyboard.up('Enter')
    await page.keyboard.down('Escape')
    await expect.poll(hash).toContain('#stories')
    for (let i = 0; i < 4; i++) await page.keyboard.down('Escape')
    await page.waitForTimeout(900)
    expect(await hash()).toContain('#stories')
    expect(await keys()).toEqual([])
    await page.close()
  })

  test('Escape lets go of a screen on the map, also from the switch for menu links', async () => {
    const { page, view, keys, hash } = await open('#map?at=one--phone')
    const menu = view.locator('.map-layer.is-menu')
    await menu.click()
    expect(await menu.getAttribute('aria-pressed')).toBe('true')
    expect(await menu.evaluate((el) => el === document.activeElement)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(hash).toBe('#map')
    expect(await keys()).toEqual([])
    await page.close()
  })

  test('a combination is for the host alone: neither the search field nor the button in focus takes it', async () => {
    const { page, view, keys, hash, focus, frame } = await open('#map')
    await view.locator('.seg [data-id=phone], .map-jump').first().focus()
    for (const press of ['Control+/', 'Control+Space', 'Alt+Space']) await page.keyboard.press(press)
    await expect.poll(keys).toEqual(['ctrl+/', 'ctrl+ ', 'alt+ '])
    expect(await hash()).toBe('#map')
    expect(await focus()).toContain('map-jump')
    expect(await view.locator('.map-jump').getAttribute('aria-expanded')).toBe('false')
    await page.keyboard.press('/')
    expect(await frame.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('combobox')
    await page.close()
  })

  test('Back and Forward are the host\'s, with the mouse as with the keys', async () => {
    const { page, view, keys, hash, say } = await open('#map')
    await say({ type: 'set', view: 'changes' })
    await expect.poll(hash).toContain('#changes')
    await view.locator('.ch-item').first().focus()
    await page.keyboard.press('Alt+ArrowLeft')
    await page.keyboard.press('Alt+ArrowRight')
    // Playwright has no button for it: what counts is that the viewer cancels all three and tells once.
    const left = await view.locator('.ch-item').first().evaluate((el) =>
      ['mousedown', 'mouseup', 'auxclick'].map((t) => el.dispatchEvent(new MouseEvent(t, { button: 3, bubbles: true, cancelable: true }))))
    expect(left).toEqual([false, false, false])
    await expect.poll(keys).toEqual(['BrowserBack', 'BrowserForward', 'BrowserBack'])
    expect(await hash()).toContain('#changes')
    await page.close()
  })

  test('there is no link to copy: the address is the frame\'s own', async () => {
    const { page, view } = await open('#screens?at=one--phone')
    await view.locator('.pic-win').focus()
    await page.keyboard.press('i')
    await view.getByText('Copy brief for an agent').waitFor()
    expect(await view.getByLabel('Copy a link to this place').count()).toBe(0)
    expect(await view.locator('.bar').count()).toBe(0)
    await page.close()
  })
})

describe('with a host', () => {
  test('nothing is painted before its colours are there, and then in them', async () => {
    const { page, frame, said, errors } = await open('#map')
    expect((await said('listening')).length).toBe(1)
    const seen = await frame.evaluate(() => {
      const s = getComputedStyle(document.documentElement)
      return ['--ground', '--panel', '--route'].map((n) => s.getPropertyValue(n)).concat(s.backgroundColor, String(document.documentElement.dataset.theme))
    })
    // An address is no colour: ours stays.
    expect(seen).toEqual(['#0b0a10', '#16141d', '#ff6f9c', 'rgb(11, 10, 16)', 'dark'])
    // The host's faint is too faint for text.
    expect(await frame.evaluate(() => document.documentElement.style.getPropertyValue('--faint'))).toMatch(/^rgb/)
    expect(errors).toEqual([])
    await page.close()
  })

  test('a host that stays silent costs a moment, not the atlas', async () => {
    const { page, frame } = await open('#map', { mute: true, src: '/?atlas=atlas/&host=1&theme=dark' })
    expect(await frame.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
    await page.close()
  })

  test('hears where the viewer is, and leads it', async () => {
    const { page, view, state, hash, say, said } = await open('#map')
    await expect.poll(async () => (await state())?.views).toEqual([
      { id: 'map', name: 'Map', count: null }, { id: 'screens', name: 'Screens', count: null }, { id: 'stories', name: 'Stories', count: 0 }, { id: 'changes', name: 'Changes', count: 1 },
    ])
    await expect.poll(async () => (await state())?.comparing).toBe(null)
    expect(await state()).toMatchObject({ view: 'map', device: null, devices: [{ id: 'phone', label: 'Phone', kind: 'phone' }] })
    await say({ type: 'set', view: 'screens', device: 'watch' })
    await expect.poll(async () => (await state())?.view).toBe('screens')
    expect(await hash()).toBe('#screens?at=one--phone')
    await say({ type: 'set', device: 'phone' })
    await expect.poll(async () => (await state())?.device).toBe('phone')
    await say({ type: 'go', hash: '#screens?sheet=1' })
    await view.locator('.sheet').waitFor()
    await say({ type: 'do', act: 'find' })
    await view.getByRole('combobox').waitFor()
    expect((await said('press')).length).toBe(0)
    await view.locator('.sheet-bar').click({ position: { x: 5, y: 5 } })
    await expect.poll(async () => (await said('press')).length).toBe(1)
    expect(await view.locator('.find').isHidden()).toBe(true)
    await page.close()
  })

  test('leads on from the screen that is shown, not from the one the address still names', async () => {
    const { page, view, hash, say } = await open('#screens?at=one--phone')
    await view.locator('.pic-win').focus()
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    await say({ type: 'set', view: 'map' })
    await expect.poll(hash).toBe('#map?at=four--phone')
    await page.close()
  })

  test('is asked for a capture to compare with', async () => {
    const { page, view, said, state } = await open('#changes', { src: '/?atlas=atlas/&host=1' })
    expect((await state()).views[3].count).toBe(null)
    await view.getByRole('button', { name: 'Choose a capture' }).click()
    await expect.poll(() => said('ask')).toEqual([{ atlas: 1, type: 'ask', what: 'compare' }])
    await page.close()
  })

  test('is asked for the pages nobody captured, one or all', async () => {
    const door = (/** @type {number} */ y, /** @type {string} */ href) => ({ x: 10, y, w: 80, h: 20, label: href, href })
    const { page, view, said } = await open('#screens?at=one--phone', { json: { 'one--phone/spots.json': () => [door(40, '/felt'), door(80, '/beton?x=1')] } })
    await view.locator('.ways-gone summary').click()
    await view.getByRole('button', { name: 'Add only /beton' }).click()
    await view.getByRole('button', { name: 'Add all 2 to the atlas' }).click()
    await expect.poll(() => said('ask')).toEqual([['/beton'], ['/felt', '/beton']].map((pages) => ({ atlas: 1, type: 'ask', what: 'add', screen: 'one--phone', pages })))
    await page.close()
  })
})

describe('from one place to the next', () => {
  test('a screen opens from the map and Escape goes back to it there; G and Space know the way too', async () => {
    const { page, view, hash, focus, errors } = await open('#map?at=two--phone')
    await view.locator('[data-id="two--phone"]').focus()
    await page.keyboard.press('Enter')
    await expect.poll(hash).toBe('#screens?at=two--phone')
    // Faster than the picture can fly.
    await page.keyboard.press('Escape')
    await expect.poll(hash).toBe('#map?at=two--phone')
    await expect.poll(() => view.locator('.layer').count()).toBe(1)
    expect(await focus()).toBe('map-key')
    await page.keyboard.press('Enter')
    await expect.poll(hash).toContain('#screens')
    await page.keyboard.press('g')
    await expect.poll(hash).toBe('#screens?sheet=1&at=two--phone')
    await view.locator('.sheet-cell').nth(3).click()
    await expect.poll(hash).toBe('#screens?at=four--phone')
    await page.keyboard.press('Escape')
    await expect.poll(hash).toBe('#screens?sheet=1&at=four--phone')
    await page.keyboard.press('g')
    await page.keyboard.press('Space')
    await expect.poll(hash).toBe('#map?at=four--phone')
    await expect.poll(() => view.locator('.carry').count()).toBe(0)
    expect(errors).toEqual([])
    await page.close()
  })

  test('an old address is the new one', async () => {
    const { page, hash } = await open('#changes?screen=three--phone&at=one--phone')
    expect(await hash()).toBe('#screens?at=three--phone')
    await page.close()
  })

  test('a link to what is not in this capture says so, until one goes on', async () => {
    const story = { id: 'first', title: 'The first', who: '', goal: '', device: 'phone', draft: false, steps: ['one--phone'] }
    for (const [from, to, id] of [['#map?at=gone--phone', '#map', 'gone--phone'], ['#screens?at=gone--phone', '#screens?at=one--phone', 'gone--phone'], ['#stories/nonsense', '#stories/first', 'nonsense']]) {
      const { page, view, hash, errors } = await open(from, { json: { '/atlas/atlas.json': () => ({ ...atlases[1], stories: [story] }) } })
      expect(await view.locator('.missed p').innerText()).toMatch(new RegExp(`^${id}\\s+is not in this capture$`))
      await expect.poll(hash).toBe(to)
      await page.locator('iframe').focus()
      await page.keyboard.press(from.startsWith('#screens') ? 'g' : '4')
      await expect.poll(hash).toMatch(/^#(changes|screens\?sheet)/)
      expect(await view.locator('.missed').isHidden()).toBe(true)
      expect(errors).toEqual([])
      await page.close()
    }
  })

  test('Escape in a search that a key opened gives the keyboard back', async () => {
    const { page, view, focus } = await open('#changes')
    await view.locator('.ch-item').first().focus()
    await page.keyboard.press('/')
    await view.getByRole('combobox').waitFor()
    await page.keyboard.press('Escape')
    expect(await focus()).toContain('ch-item')
    await page.close()
  })

  test('digits are for the views, unless a screen is chosen', async () => {
    const { page, view, hash } = await open('#map')
    await view.locator('.map-jump').focus()
    await page.keyboard.press('3')
    await expect.poll(hash).toBe('#stories')
    await page.keyboard.press('1')
    await expect.poll(hash).toBe('#map')
    await page.keyboard.press('/')
    await page.keyboard.type('four')
    await page.keyboard.press('Enter')
    await expect.poll(hash).toBe('#map?at=four--phone')
    await page.keyboard.press('3')
    expect(await hash()).toBe('#map?at=four--phone')
    await page.close()
  })

  test('the keyboard and a screen reader are told where they are after each change', async () => {
    const { page, frame } = await open('#map')
    const at = () => frame.evaluate(() => {
      const el = /** @type {HTMLElement} */ (document.activeElement)
      return [el.closest('.layer')?.getAttribute('aria-label'), !el.closest('[inert]')]
    })
    await page.locator('iframe').focus()
    for (const [key, name] of [['2', 'One screen'], ['g', 'All screens'], ['3', 'Stories'], ['4', 'Changes'], ['1', 'Map']]) {
      await page.keyboard.press(key)
      await expect.poll(at).toEqual([name, true])
      await page.waitForTimeout(250)
    }
    await page.close()
  })

  test('an atlas without a screen says so in every view', async () => {
    const none = () => ({ ...atlases[1], screens: [], edges: [] })
    for (const [hash, text] of [['#map', 'No screens yet'], ['#screens', 'No screens yet'], ['#screens?sheet=1', 'No screens yet'], ['#stories', 'No stories yet'], ['#changes', 'Compare with another capture']]) {
      const { page, view, errors } = await open(String(hash), { src: '/?atlas=atlas/&host=1', json: { '/atlas/atlas.json': none } })
      await view.locator('.stage').getByText(text).first().waitFor()
      expect(errors).toEqual([])
      await page.close()
    }
  })

  test('without motion nothing is carried', async () => {
    const { page, view, hash } = await open('#map?at=two--phone', { before: (p) => p.emulateMedia({ reducedMotion: 'reduce' }) })
    await view.locator('[data-id="two--phone"]').focus()
    await page.keyboard.press('Enter')
    await expect.poll(hash).toContain('#screens')
    expect(await view.locator('.layer').count()).toBe(1)
    await page.close()
  })
})

describe('alone', () => {
  test('has a bar; the theme is a choice that is kept', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, colorScheme: 'light' })
    await page.goto(`${files.url}/?atlas=atlas/`)
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme)
    await page.locator('.bar').getByLabel('Dark colours').click()
    expect(await theme()).toBe('dark')
    await page.reload()
    await page.locator('.bar').getByLabel('Light colours').click()
    expect(await theme()).toBe('light')
    await page.locator('.bar').getByRole('button', { name: /^Changes/ }).click()
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#changes')
    await page.close()
  })

  test('its title says where one is, and the tips name the digits only where these lead there', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } })
    await page.goto(`${files.url}/?atlas=atlas/#map`)
    const keys = () => page.locator('.bar nav button').evaluateAll((all) => all.map((b) => /** @type {HTMLElement} */ (b).dataset.key ?? ''))
    await expect.poll(() => page.title()).toBe('Map, Fixture atlas')
    expect(await keys()).toEqual(['1', '2', '3', '4'])
    await page.locator('.bar').getByRole('button', { name: 'Screens' }).click()
    await expect.poll(() => page.title()).toBe('Screen one, Fixture atlas')
    expect(await keys()).toEqual(['', '', '', ''])
    await page.close()
  })

  test('a damaged atlas is explained in words', async () => {
    const page = await browser.newPage()
    for (const [lacks, says] of /** @type {const} */ ([['areas', 'areas is not a list'], ['stories', 'stories is not a list']])) {
      await page.route('**/atlas/atlas.json', (r) => r.fulfill({ json: { ...atlases[1], [lacks]: undefined } }))
      await page.goto(`${files.url}/?atlas=atlas/&lacks=${lacks}`)
      await expect.poll(() => page.locator('.trouble').textContent()).toContain(says)
    }
    await page.close()
  })

  test('says what is wrong and what to do', async () => {
    const page = await browser.newPage()
    for (const [atlas, says] of /** @type {[string, RegExp][]} */ ([['nowhere/', /There is no atlas here yet.*Read again/s], ['//example.org/', /on another site/]])) {
      await page.goto(`${files.url}/?atlas=${encodeURIComponent(atlas)}`)
      await expect.poll(() => page.locator('.trouble').textContent()).toMatch(says)
    }
    await page.close()
  })
})

describe('comparing in the browser', () => {
  const SAYS = '1 screen changed, 5 the same (1 of them except for times, codes and the like)'
  const DONE = '5 are the same'

  test('finds what the command line finds', async () => {
    const { page, view, errors } = await open('#changes')
    await expect.poll(() => view.locator('.ch-progress').textContent()).toBe(DONE)
    expect(await view.locator(SUMS).textContent()).toBe(SAYS)
    expect(errors).toEqual([])
    await page.close()
    const diff = await compare(join(tmp, 'before'), join(tmp, 'atlas'))
    rmSync(join(tmp, 'atlas/diff.json'))
    expect(diff.screens.map((s) => [s.state, s.ignored])).toEqual([['changed', undefined], ['same', 1], ...Array(4).fill(['same', undefined])])
  })

  test('where the browser has no OffscreenCanvas', async () => {
    const { page, view } = await open('#changes', { before: async (p) => {
      await p.addInitScript(() => delete (/** @type {any} */ (window).OffscreenCanvas))
      await p.route('**/differ.worker*.js', async (r) => {
        const got = await r.fetch()
        await r.fulfill({ response: got, body: `delete self.OffscreenCanvas;${await got.text()}` })
      })
    } })
    await expect.poll(() => view.locator('.ch-progress').textContent()).toBe(DONE)
    expect(await view.locator(SUMS).textContent()).toBe(SAYS)
    await page.close()
  })

  test('a damaged earlier capture costs the comparison, not the map', async () => {
    const [was] = atlases
    for (const [flawed, says] of /** @type {[any, RegExp][]} */ ([
      [{ ...was, failed: undefined }, /earlier capture is damaged \(failed is not a list/],
      [{ ...was, screens: null }, /screens is not a list/],
      [{ ...was, screens: was.screens.map((/** @type {any} */ s, /** @type {number} */ i) => (i ? s : { ...s, size: undefined })) }, /no size/],
      [{ ...was, screens: was.screens.map((/** @type {any} */ s) => ({ ...s, varies: {} })) }, /varies is not a list of boxes/],
      [{ ...was, format: 'atlas/9' }, /It says “atlas\/9”/],
    ])) {
      const { page, view, errors, say } = await open('#map', { json: { '/before/atlas.json': () => flawed } })
      await view.locator('.map canvas, canvas').first().waitFor()
      await say({ type: 'set', view: 'changes' })
      await expect.poll(() => view.locator('.ch-nil').textContent()).toMatch(says)
      expect(errors).toEqual([])
      await page.close()
    }
  })

  test('a diff.json that is none is as good as missing', async () => {
    const [was, now] = atlases.map(({ capturedAt, commit, branch }) => ({ capturedAt, commit, branch }))
    const { page, view } = await open('#changes', { json: { '/atlas/diff.json': () => ({ format: 'atlas-diff/2', before: was, after: now }) } })
    await expect.poll(() => view.locator(SUMS).textContent()).toBe(SAYS)
    await page.close()
  })

  test('a capture that is replaced meanwhile gives no result, and says so', async () => {
    const later = { ...atlases[1], capturedAt: '2026-12-24T13:00:00Z' }
    for (const lost of [false, true]) {
      const { page, view } = await open('#changes', {
        json: { '/atlas/atlas.json': (n) => (n ? later : undefined) },
        before: (p) => (lost ? p.route('**/atlas/screens/four--phone/shot.png', (r) => r.fulfill({ status: 404 })) : Promise.resolve()),
      })
      await expect.poll(() => view.locator('.ch > .ch-nil').textContent()).toMatch(/was replaced while they were compared/)
      expect(await view.locator('.ch-item').count()).toBe(0)
      await view.getByRole('button', { name: 'Load the new one' }).click()
      await expect.poll(() => view.locator('.ch-progress').textContent()).toBe(lost ? '4 are the same' : DONE)
      await page.close()
    }
  })
})

describe('changes', () => {
  test('are grouped by how much there is to see, with the picture next to it', async () => {
    const thin = (/** @type {any} */ a, /** @type {string} */ id) => ({ ...a, screens: a.screens.filter((/** @type {any} */ s) => s.id !== id), edges: [] })
    const { page, view, hash, errors } = await open('#changes', { json: { '/before/atlas.json': () => thin(atlases[0], 'five--phone'), '/atlas/atlas.json': () => thin(atlases[1], 'six--phone') } })
    await expect.poll(() => view.locator('.ch-list h3').allTextContents()).toEqual(['Worth a look1', 'New1', 'Removed1'])
    expect(await view.locator('.ch-item').count()).toBe(3)
    // A phone's pictures start side by side.
    await view.locator('.ch-item').first().click()
    expect(await view.locator('.ch-win').count()).toBe(2)
    await page.keyboard.press('ArrowDown')
    await expect.poll(hash).toBe('#changes?at=five--phone')
    await view.getByText('This screen is new').waitFor()
    await page.keyboard.press('ArrowDown')
    await view.getByText('This screen is gone').waitFor()
    expect(errors).toEqual([])
    await page.close()
  })

  test('F flips, held it only shows the other for as long; M takes the frames away', async () => {
    const { page, view } = await open('#changes?at=one--phone')
    await view.locator('.ch-item').first().focus()
    const flipped = () => view.locator('.ch-pane.is-flipped').count()
    await view.locator('.ch-marks').first().waitFor()
    await page.keyboard.press('f')
    await view.locator('.ch-pane.is-flip').waitFor()
    const was = await flipped()
    await page.keyboard.press('f')
    expect(await flipped()).toBe(1 - was)
    await page.keyboard.down('f')
    expect(await flipped()).toBe(was)
    await page.waitForTimeout(400)
    await page.keyboard.up('f')
    await expect.poll(flipped).toBe(1 - was)
    await page.keyboard.press('m')
    await expect.poll(() => view.locator('.ch-marks').first().isHidden()).toBe(true)
    await page.close()
  })

  test('of one device only: the list says so, and lets go of it', async () => {
    const { page, view, hash } = await open('#changes?device=phone')
    const filter = view.getByLabel('Order and filter')
    await view.locator('.ch-item').first().waitFor()
    expect(await filter.getAttribute('aria-pressed')).toBe('true')
    await view.getByText(/^Only/).waitFor()
    await view.getByRole('button', { name: 'Show all' }).click()
    await expect.poll(hash).not.toContain('device')
    expect(await filter.getAttribute('aria-pressed')).toBe('false')
    await page.close()
  })

  test('arrows stay in the list of areas while it is open', async () => {
    const { page, view, hash, frame } = await open('#changes')
    await view.locator('.ch-item').first().waitFor()
    const was = await hash()
    await view.getByLabel('Order and filter').click()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    expect(await hash()).toBe(was)
    expect(await frame.evaluate(() => !!document.activeElement?.closest('.ch-filter'))).toBe(true)
    await page.close()
  })

  test('nothing changed is an answer too', async () => {
    const { page, view } = await open('#changes', { src: '/?atlas=atlas/&before=atlas/&host=1' })
    await view.getByText('Nothing changed').waitFor()
    await view.getByRole('button', { name: /Compare with/ }).waitFor()
    await page.close()
  })
})

describe('stories', () => {
  const told = () => ({ ...atlases[1], stories: ['first', 'second'].map((id) => ({ id, title: `The ${id}`, who: 'Guest', goal: 'Play', device: 'phone', draft: false, steps: ['one--phone', 'two--phone', 'three--phone'] })) })

  test('are walked with the arrows, change with up and down, and play by themselves', async () => {
    const { page, view, hash, errors } = await open('#stories', { json: { '/atlas/atlas.json': told } })
    await view.locator('.st-rail').focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(hash).toBe('#stories/first?at=2')
    // The words of the button stand between the steps; the third is not reached by one from the second.
    expect(await view.locator('.st-rail').innerText()).toMatch(/two[\s\S]*Button not recorded/)
    await page.keyboard.press('ArrowDown')
    await expect.poll(hash).toMatch(/^#stories\/second/)
    await page.keyboard.press('Space')
    await expect.poll(() => view.locator('.st-play').textContent()).toBe('Pause')
    await expect.poll(hash, { timeout: 5000 }).toBe('#stories/second?at=2')
    // While it plays, a step is where it goes on from. Space stops it.
    await page.keyboard.press('ArrowRight')
    expect(await view.locator('.st-play').textContent()).toBe('Pause')
    await page.keyboard.press('Space')
    expect(await view.locator('.st-play').textContent()).toBe('Play')
    await page.keyboard.press('Enter')
    await expect.poll(hash).toBe('#screens?at=three--phone')
    await page.keyboard.press('Escape')
    await expect.poll(hash).toBe('#stories/second?at=3')
    await page.keyboard.press('Escape')
    await expect.poll(hash).toContain('#map')
    expect(errors).toEqual([])
    await page.close()
  })

  test('a picture is named by what a press on it does', async () => {
    const { page, view } = await open('#stories/first?at=2', { json: { '/atlas/atlas.json': told } })
    const names = () => view.locator('button.st-win').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')?.replace(/\. New here.*/, '')))
    await expect.poll(names).toEqual(['Step 1: Screen one', 'Open Screen two', 'Step 3: Screen three'])
    await page.keyboard.press('ArrowRight')
    await view.locator('.st-rail').press('ArrowRight')
    await expect.poll(names).toEqual(['Step 1: Screen one', 'Step 2: Screen two', 'Open Screen three'])
    await page.close()
  })

  test('without any, it says where they are written', async () => {
    const { page, view } = await open('#stories')
    await view.getByText('No stories yet').waitFor()
    await view.getByText("stories: [{ id: 'first-order'").waitFor()
    await page.close()
  })
})
