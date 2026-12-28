/** The view Changes with shared parts and commits: a header that got higher, a new footer, and who did it. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { problems } from '../src/format.mjs'
import { serve } from '../src/serve.mjs'

/** @type {import('playwright').Browser} */
let browser
/** @type {string} */
let tmp
/** @type {Awaited<ReturnType<typeof serve>>} */
let files
/** @type {import('../src/format.mjs').Diff} */
let diff

const IDS = ['start', 'book', 'games', 'scores', 'help']
const DEVICES = { phone: { label: 'Phone', width: 200, height: 300, touch: true }, desktop: { label: 'Desktop', width: 600, height: 300, touch: false } }
const HIGH = 700
const LONG = 'A subject that is much too long for one line of the list, mit Umlauten wie ä, and with <img src=x onerror="window.hit=1"> in it'
/** The header of the phone grows from 40 to 60; the footer has another colour. @param {boolean} phone @param {boolean} later */
const partsOf = (phone, later) => {
  const head = phone && later ? 60 : 40
  const w = phone ? 200 : 600
  return { head, high: HIGH + head - 40, parts: [{ key: 'header.top', name: 'Header', x: 0, y: 0, w, h: head }, { key: 'footer.end', name: 'Footer', x: 0, y: HIGH + head - 120, w, h: 80 }] }
}

beforeAll(async () => {
  browser = await chromium.launch()
  tmp = mkdtempSync(join(tmpdir(), 'atlas-changes-'))
  await build({ root: fileURLToPath(new URL('../viewer', import.meta.url)), logLevel: 'silent', build: { outDir: join(tmp, 'viewer'), emptyOutDir: true } })
  // Beside the viewer: only there does the server let a page run scripts.
  mkdirSync(join(tmp, 'viewer/host'))
  writeFileSync(join(tmp, 'viewer/host/index.html'), `<!doctype html><body style="margin:0"><script>
    addEventListener('message', (e) => e.data.type === 'listening' && e.source.postMessage({ atlas: 1, type: 'look', theme: 'dark', tokens: {} }, '*'))
    document.body.innerHTML = '<iframe width="600" height="700" style="border:0" src="' + new URLSearchParams(location.search).get('src') + '"></iframe>'</script>`)
  const page = await browser.newPage()
  const draw = (/** @type {string} */ id, /** @type {boolean} */ phone, /** @type {boolean} */ later) => page.evaluate(async ({ w, h, head, foot, change, later }) => {
    const c = new OffscreenCanvas(w, h)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
    const box = (/** @type {string} */ colour, /** @type {number[]} */ [x, y, bw, bh]) => ((g.fillStyle = colour), g.fillRect(x, y, bw, bh))
    box('white', [0, 0, w, h])
    box('navy', [0, 0, w, head])
    for (let y = 30; y < 500; y += 60) box('grey', [20, head + y, w - 40, 20])
    box(later ? 'teal' : 'silver', [0, foot, w, 80])
    if (change) box('orange', [60, head + 175, 80, 10])
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]
  }, { w: phone ? 200 : 600, h: partsOf(phone, later).high, head: partsOf(phone, later).head, foot: partsOf(phone, later).parts[1].y, change: later && id === 'book', later })
  const stamp = (/** @type {boolean} */ later) => ({ capturedAt: later ? '2026-12-24T12:00:00Z' : '2026-12-20T12:00:00Z', commit: later ? 'ffff0006' : 'aaaa0000', branch: 'dev' })
  for (const later of [false, true]) {
    const dir = join(tmp, later ? 'atlas' : 'before')
    const screens = []
    for (const device of ['phone', 'desktop'])
      for (const id of IDS) {
        if (id === 'help' && !later) continue
        const at = `screens/${id}--${device}`
        const { high, parts } = partsOf(device === 'phone', later)
        mkdirSync(join(dir, at), { recursive: true })
        const shot = Buffer.from(await draw(id, device === 'phone', later))
        for (const f of ['shot.png', 'thumb.png']) writeFileSync(join(dir, at, f), shot)
        writeFileSync(join(dir, at, 'spots.json'), '[]')
        screens.push({
          id: `${id}--${device}`, screen: id, device, theme: 'light', area: id === 'games' ? 'play' : 'main', group: 'G', title: `The ${id}`, actor: null, locale: 'en', path: `/${id}`, journey: null, n: 0,
          size: { w: device === 'phone' ? 200 : 600, h: high }, clipped: false, parts, shot: `${at}/shot.png`, thumb: `${at}/thumb.png`, page: null, spots: `${at}/spots.json`, checks: null, notes: [],
        })
      }
    const atlas = {
      format: 'atlas/2', product: 'Fixture', locale: 'en', ...stamp(later), devices: DEVICES, areas: [{ id: 'main', name: 'Main', blurb: '' }, { id: 'play', name: 'Play', blurb: '' }],
      actors: {}, screens, edges: [], stories: [], findings: [], failed: [],
    }
    expect(problems(atlas)).toEqual([])
    writeFileSync(join(dir, 'atlas.json'), JSON.stringify(atlas))
  }
  await page.close()
  const by = (/** @type {string[][]} */ ...x) => x.map((commits) => ({ commits }))
  const on = (/** @type {string} */ device) => IDS.slice(0, 4).map((id) => `${id}--${device}`)
  diff = {
    format: 'atlas-diff/2', before: stamp(false), after: stamp(true),
    screens: [...on('phone'), ...on('desktop')].map((id) => {
      const parts = id.endsWith('phone') ? ['header.top', 'footer.end'] : ['footer.end']
      if (id.startsWith('book')) return { id, state: 'changed', changed: 2, parts, by: by(['cccc0003aaaa'], ['ffff0006']) }
      if (id === 'scores--phone') return { id, state: 'changed', changed: 1, parts, by: by(['cccc0003aaaa', 'dddd0004']) }
      return { id, state: 'same', changed: 0, parts }
    }),
    shared: [
      { key: 'header.top', name: 'Header', device: 'phone', screens: on('phone'), changed: 30, by: by(['bbbb0002']) },
      { key: 'footer.end', name: 'Footer', device: 'phone', screens: on('phone'), changed: 90, by: by(['aaaa0001']) },
      { key: 'footer.end', name: 'Footer', device: 'desktop', screens: on('desktop'), changed: 80, by: by(['aaaa0001']) },
    ],
    commits: [['aaaa0001', 'New footer'], ['bbbb0002', 'Higher header'], ['cccc0003aaaa', LONG], ['dddd0004', 'Fourth'], ['eeee0005', 'Update dependencies'], ['ffff0006', 'Newest']]
      .map(([sha, subject], i) => ({ sha, subject, author: 'Sam', at: `2026-12-2${i}T18:00:00+01:00` })),
  }
  diff.screens.push(...['help--phone', 'help--desktop'].map((id) => ({ id, state: /** @type {const} */ ('new'), changed: 100 })))
  files = await serve({ '/': join(tmp, 'viewer'), '/atlas/': join(tmp, 'atlas'), '/before/': join(tmp, 'before') })
})
afterAll(async () => {
  await files?.close()
  await browser?.close()
  rmSync(tmp, { recursive: true, force: true })
})

/** @param {string} hash @param {{ with?: Partial<import('../src/format.mjs').Diff>, width?: number }} [o] `with`: other content for diff.json */
async function open(hash, { with: more = {}, width = 1200 } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 700 } })
  /** @type {string[]} */
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/atlas/diff.json', (r) => r.fulfill({ json: { ...diff, ...more } }))
  await page.goto(`${files.url}/?before=before/&theme=light${hash}`)
  await page.locator('.ch').waitFor()
  return { page, errors, hash: () => page.evaluate(() => decodeURIComponent(location.hash)), heads: () => page.locator('.ch-list h3').allTextContents(), name: () => page.locator('.ch-name h2').textContent() }
}
/** Where the frames are, as shares of the page. @param {import('playwright').Page} page @param {string} which */
const frames = (page, which) => page.locator(`.ch-marks.is-${which} i`).evaluateAll((all) => all.map((x) => {
  const [r, p] = [x.getBoundingClientRect(), /** @type {Element} */ (x.closest('.ch-full')).getBoundingClientRect()]
  return { top: (r.top - p.top) / p.height, high: r.height / p.height }
}))
const row = (/** @type {import('playwright').Page} */ page, /** @type {string} */ name) => page.locator('.ch-item', { hasText: name })

describe('a part that many screens share', () => {
  test('is one line, and the screens that have nothing else are in none', async () => {
    const { page, heads, errors } = await open('#changes')
    expect(await page.locator('.ch-title').innerText()).toBe('5 screens differ and 2 shared parts')
    expect(await page.locator('.ch-progress').textContent()).toBe('5 otherwise the same')
    expect(await page.locator('.bar [data-id=changes] .n').textContent()).toBe('7')
    await page.getByLabel('Order and filter').click()
    await page.getByRole('button', { name: 'By size' }).click()
    expect(await heads()).toEqual(['On many screens2', 'Worth a look3', 'New2'])
    expect(await page.locator('.ch-item.is-part').allInnerTexts()).toEqual([expect.stringMatching(/^Footer\s+on 8 screens\s+90 %$/), expect.stringMatching(/^Header\s+on 4 screens\s+30 %$/)])
    expect(await page.locator('.ch-item', { hasText: /The (start|games)/ }).count()).toBe(0)
    expect(errors).toEqual([])
    await page.close()
  })

  test('is shown framed on one screen, in all three ways, and N and P go to the others that have it', async () => {
    const { page, hash, name } = await open('#changes')
    await row(page, 'Footer').click()
    // First one on which nothing else differs.
    await expect.poll(hash).toBe('#changes?at=start--phone/footer.end')
    expect(await name()).toBe('Footer')
    for (const way of ['side', 'slide', 'flip']) {
      await page.locator(`.ch-does [data-id=${way}]`).click()
      for (const which of ['before', 'after']) {
        const [f, ...more] = await frames(page, which)
        expect(more).toEqual([])
        // The header above it grew, and still both footers are at the same height.
        expect(f.top).toBeCloseTo(640 / 720, 2)
        expect(f.high).toBeCloseTo(80 / 720, 2)
      }
      const seen = await page.locator('.ch-marks.is-after i').evaluate((x) => {
        const [r, w] = [x.getBoundingClientRect(), /** @type {Element} */ (x.closest('.ch-win')).getBoundingClientRect()]
        return r.top >= w.top - 1 && r.bottom <= w.bottom + 1
      })
      expect(seen).toBe(true)
    }
    await page.keyboard.press('n')
    await expect.poll(hash).toBe('#changes?at=book--phone/footer.end')
    expect(await page.locator('.ch-place').innerText()).toMatch(/The book[\s\S]*2 of 8 screens/)
    await page.keyboard.press('p')
    await page.keyboard.press('p')
    await expect.poll(hash).toBe('#changes?at=scores--desktop/footer.end')
    await page.close()
  })

  test('says under one commit only what that one changed too', async () => {
    const { shot, thumb, size } = { shot: 'screens/book--phone/shot.png', thumb: 'screens/book--phone/thumb.png', size: { w: 200, h: 720 } }
    const seen = { shot, thumb, size, parts: [] }
    const screens = diff.screens.map((s) => (s.id === 'book--phone' ? { ...s, by: ['cccc0003aaaa', 'ffff0006'].map((c) => ({ commits: [c], was: seen, now: seen })) } : s))
    // The desktop's footer is another commit's, and no word of it belongs on the phone.
    const shared = diff.shared?.map((p) => (p.key === 'header.top' ? { ...p, by: [{ commits: ['ffff0006'] }] } : p.device === 'desktop' ? { ...p, by: [{ commits: ['ffff0006'] }] } : p))
    const { page } = await open('#changes?at=book--phone', { with: { screens, shared } })
    const also = () => page.locator('.ch-also').allInnerTexts()
    await expect.poll(also).toEqual([expect.stringContaining('only what this one did'), 'Also changed: Header, on 4 screens'])
    await page.keyboard.press('p')
    await expect.poll(also).toEqual([expect.stringContaining('only what this one did')])
    await page.getByRole('button', { name: 'All 2 together' }).click()
    await expect.poll(also).toEqual([expect.stringContaining('all 2 did'), 'Also changed: Footer, on 8 screens, Header, on 4 screens'])
    await page.close()
  })

  test('has an address; the one of a screen that only has this change leads there too, and older ones still work', async () => {
    for (const [at, title, place] of [['games--phone/header.top', 'Header', /The games/], ['games--desktop', 'Footer', /The games/], ['/header.top', 'Header', /The start/], ['book--phone', 'The book', /Main › G/], ['gone--phone', 'The book', /Main/]]) {
      const { page, name } = await open(`#changes?at=${encodeURIComponent(String(at))}`)
      expect(await name()).toBe(title)
      expect(await page.locator('.ch-place').innerText()).toMatch(place)
      await page.close()
    }
  })

  test('is not framed on a screen that has a change of its own; a quiet line leads to it and back', async () => {
    const { page, hash, name } = await open('#changes?at=book--phone')
    // The page below the header moved by 20 and has one new box, 175 below the header. A frame keeps some distance.
    await expect.poll(async () => (await frames(page, 'after')).length).toBe(1)
    const [[was], [now]] = [await frames(page, 'before'), await frames(page, 'after')]
    expect(now.top * 720).toBeGreaterThan(195)
    expect((now.top + now.high) * 720).toBeLessThan(285)
    expect((now.top - was.top) * 720).toBeCloseTo(20, 0)
    await page.getByRole('button', { name: 'Footer, on 8 screens' }).click()
    await expect.poll(hash).toBe('#changes?at=book--phone/footer.end')
    expect(await name()).toBe('Footer')
    await page.getByRole('button', { name: 'the rest of this screen' }).click()
    await expect.poll(name).toBe('The book')
    await page.goBack()
    await expect.poll(name).toBe('Footer')
    await page.close()
  })

  test('is a change, also when no screen has one of its own', async () => {
    const same = diff.screens.filter((s) => s.state !== 'new').map(({ by: _, ...s }) => ({ ...s, state: /** @type {const} */ ('same'), changed: 0 }))
    const { page, name } = await open('#changes', { with: { screens: same } })
    expect(await name()).toBe('Header')
    expect(await page.locator('.ch-title').innerText()).toBe('2 shared parts differ')
    expect(await page.getByText('Nothing changed').count()).toBe(0)
    await page.close()
  })

  test('stays chosen on another device, on the same screen there; without one the list goes on', async () => {
    const { page, hash, name } = await open(`#changes?at=${encodeURIComponent('games--phone/footer.end')}`)
    await page.locator('.bar').getByRole('button', { name: 'Desktop' }).click()
    await expect.poll(hash).toBe('#changes?at=games--desktop/footer.end&device=desktop')
    expect(await page.locator('.ch-place').innerText()).toMatch(/3 of 4 screens/)
    await page.goto(`${files.url}/?before=before/#changes?at=${encodeURIComponent('games--phone/header.top')}`)
    await page.locator('.bar').getByRole('button', { name: 'Desktop' }).click()
    await expect.poll(name).toBe('The book')
    expect(await row(page, 'Header').count()).toBe(0)
    await page.close()
  })
})

describe('by commit', () => {
  test('is the first order: the newest on top, a screen under each that changed it, then one of several, then what nobody looked up', async () => {
    const { page, heads, hash } = await open('#changes')
    const all = await heads()
    expect(all.map((x) => x.replace(/(Sam).*/, '$1'))).toEqual(['Newest2Sam', `${LONG}2Sam`, 'Higher header1Sam', 'New footer1Sam', 'One of 2 commits1', 'Not looked up2'])
    expect(await page.locator('.ch-of li').allTextContents()).toEqual(['Fourth', LONG])
    // One line in the list, however long.
    expect(await page.locator('.ch-commit').nth(1).evaluate((el) => el.clientHeight)).toBe(await page.locator('.ch-commit').nth(0).evaluate((el) => el.clientHeight))
    await row(page, 'The book').first().click()
    for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown')
    // The same screen again, under the next commit, and only this line is the chosen one.
    await expect.poll(() => page.locator('.ch-item').evaluateAll((x) => x.findIndex((b) => b.ariaCurrent === 'true'))).toBe(2)
    expect(await hash()).toMatch(/^#changes\?at=book--(phone|desktop)$/)
    expect(await page.locator('.ch-item[aria-current]').count()).toBe(1)
    await page.close()
  })

  test('the head names the commits whole and as text, and copies a number', async () => {
    const { page, errors } = await open('#changes?at=book--phone')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    const lines = page.locator('.ch-by > li')
    expect(await lines.nth(0).innerText()).toMatch(/^Newest Sam, .*2026.*\sffff0006$/)
    expect(await lines.nth(1).innerText()).toContain(LONG)
    expect(await page.evaluate(() => /** @type {any} */ (window).hit ?? document.querySelectorAll('.ch img[src=x]').length)).toBe(0)
    await lines.nth(1).getByRole('button', { name: 'cccc0003' }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('cccc0003aaaa')
    await row(page, 'The scores').click()
    expect(await lines.nth(0).innerText()).toMatch(/^One of these 2 commits:\s+Fourth/)
    expect(errors).toEqual([])
    await page.close()
  })

  test('commits that changed nothing are named when all the rest was looked up', async () => {
    const { page } = await open('#changes', { with: { screens: diff.screens.filter((s) => s.state !== 'new') } })
    await page.getByText('1 commit changed no screen').click()
    await page.locator('.ch-idle').getByText('Update dependencies').waitFor()
    await page.close()
  })

  test('is not offered where nobody looked, and nothing is said about commits', async () => {
    const { page, heads } = await open('#changes', { with: { commits: undefined, screens: diff.screens.map(({ by: _, ...s }) => s), shared: diff.shared?.map(({ by: _, ...s }) => s) } })
    expect(await heads()).toEqual(['On many screens2', 'Worth a look3', 'New2'])
    await page.getByLabel('Order and filter').click()
    await page.getByRole('button', { name: 'By area' }).waitFor()
    expect(await page.getByRole('button', { name: 'By commit' }).count()).toBe(0)
    expect(await page.getByLabel('Order and filter').getAttribute('aria-pressed')).toBe('false')
    await page.close()
  })
})

describe('what each commit did', () => {
  /** The book changed twice, and nobody could get to the help before the third commit. */
  const steps = () => {
    const at = (/** @type {string} */ dir, /** @type {string} */ id, h = 720) => ({ shot: `${dir}/${id}/shot.png`, thumb: `${dir}/${id}/thumb.png`, size: { w: 200, h }, parts: partsOf(true, h > 700).parts })
    const [was, now, help] = [at('../before/screens', 'book--phone', 700), at('screens', 'book--phone'), at('screens', 'help--phone')]
    return diff.screens.map((s) => {
      if (s.id === 'book--phone') return { ...s, by: [{ commits: ['cccc0003aaaa'], was: { ...now, shot: 'screens/scores--phone/shot.png' }, now }, { commits: ['ffff0006'], was: now, now: { ...now, shot: 'screens/start--phone/shot.png' } }] }
      if (s.id === 'help--phone') return { ...s, unreached: true, by: [{ commits: ['cccc0003aaaa'], was: null, now: help }, { commits: ['ffff0006'], was: help, now: { ...help, shot: 'screens/start--phone/shot.png' } }] }
      // Out of the folder: nobody follows that.
      if (s.id === 'help--desktop') return { ...s, by: [{ commits: ['ffff0006'], was, now }] }
      return s
    })
  }
  const shots = (/** @type {import('playwright').Page} */ page) => page.locator('.ch-stage .vp-shot').evaluateAll((x) => x.map((i) => new URL(/** @type {HTMLImageElement} */ (i).src).pathname.split('/').at(-2)))

  test('a screen shows the pictures of the commit it is under; N and P go through its history, a link shows all of it', async () => {
    const { page, name, errors } = await open('#changes', { with: { screens: steps() } })
    const line = page.locator('.ch-item[data-id="book--phone"]')
    await line.first().click()
    expect(await shots(page)).toEqual(['book--phone', 'start--phone'])
    expect(await page.locator('.ch-place').innerText()).toMatch(/change 2 of 2/)
    expect(await page.locator('.ch-by').innerText()).not.toContain(LONG)
    await page.keyboard.press('p')
    await expect.poll(() => shots(page)).toEqual(['scores--phone', 'book--phone'])
    expect(await page.locator('.ch-place').innerText()).toMatch(/change 1 of 2/)
    expect(await page.locator('.ch-item[aria-current]').getAttribute('data-in')).toBe('cccc0003aaaa')
    expect(await page.getByRole('button', { name: 'What changed it before that' }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'All 2 together' }).click()
    expect(await page.locator('.ch-stage .vp-shot').evaluateAll((x) => x.map((i) => new URL(/** @type {HTMLImageElement} */ (i).src).pathname.split('/')[1]).sort())).toEqual(['atlas', 'before'])
    await page.getByRole('button', { name: 'Only this commit' }).click()
    expect(await shots(page)).toEqual(['scores--phone', 'book--phone'])
    expect(await name()).toBe('The book')
    expect(errors).toEqual([])
    await page.close()
  })

  test('the commit that brought a screen has one picture, the next one two', async () => {
    const { page } = await open('#changes?at=help--phone', { with: { screens: steps() } })
    expect(await shots(page)).toHaveLength(2)
    await page.keyboard.press('p')
    await page.getByText('This screen came with this commit').waitFor()
    expect(await shots(page)).toEqual(['help--phone'])
    expect(await page.locator('.ch-item[data-id="help--phone"] .ch-much').allInnerTexts()).toEqual(['changed', 'new'])
    await page.close()
  })

  test('a path out of the folder is not followed', async () => {
    const { page } = await open('#changes?at=help--desktop', { with: { screens: steps() } })
    await page.getByText('This screen is new. The capture before does not have it.').waitFor()
    await page.close()
  })
})

test('the two pictures never carry the same: their commits, or the times to the second', async () => {
  const tags = async (/** @type {Partial<import('../src/format.mjs').Diff>} */ more, /** @type {any} */ stamps = {}) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 700 } })
    for (const [dir, at] of Object.entries(stamps))
      await page.route(`**/${dir}/atlas.json`, async (r) => {
        const got = await r.fetch()
        await r.fulfill({ json: { ...(await got.json()), ...at } })
      })
    await page.route('**/atlas/diff.json', (r) => r.fulfill({ json: { ...diff, ...more } }))
    await page.goto(`${files.url}/?before=before/&theme=light#changes?at=book--phone`)
    await page.locator('.ch-tag').first().waitFor()
    const got = await page.locator('.ch-tag').allInnerTexts()
    await page.close()
    return got
  }
  expect(await tags({})).toEqual(['Before aaaa000', 'After ffff000'])
  const [before, after] = ['10', '50'].map((s) => ({ capturedAt: `2026-12-24T12:00:${s}Z`, commit: 'aaaa0000', branch: 'dev' }))
  const [was, now] = await tags({ before, after }, { before, atlas: after })
  expect([was, now]).toEqual([expect.stringMatching(/^Before .*:10/), expect.stringMatching(/^After .*:50/)])
})

test('a screen neither capture has is named, and the first change is shown', async () => {
  const { page, name } = await open('#changes?at=gone--phone')
  expect(await page.locator('.missed p').innerText()).toMatch(/^gone--phone\s+is not in this capture$/)
  expect(await name()).toBe('The book')
  await page.locator('.missed').getByRole('button', { name: 'Close' }).click()
  expect(await page.locator('.missed').isHidden()).toBe(true)
  await page.goto(`${files.url}/?before=before/#changes?at=games--phone`)
  await page.locator('.ch-item').first().waitFor()
  expect(await page.locator('.missed').isHidden()).toBe(true)
  await page.close()
  const still = await open(`#changes?at=${diff.screens[0].id}`, { with: { screens: diff.screens.map((x, i) => (i ? x : { ...x, state: 'same', changed: 0 })), shared: [] } })
  expect(await still.page.locator('.missed p').innerText()).toMatch(/did not change$/)
  await still.page.close()
})

test('Enter opens the list of commits that changed nothing', async () => {
  const { page, hash } = await open('#changes', { with: { screens: diff.screens.filter((s) => s.state !== 'new') } })
  await page.locator('.ch-idle summary').focus()
  await page.keyboard.press('Enter')
  await page.locator('.ch-idle').getByText('Update dependencies').waitFor()
  expect(await hash()).toMatch(/^#changes/)
  await page.close()
})

test('a part that another commit changed on each device opens on the device the address names', async () => {
  const shared = diff.shared?.map((p) => (p.device === 'desktop' ? { ...p, by: [{ commits: ['ffff0006'] }] } : p))
  for (const [id, subject] of [['games--phone', 'New footer'], ['games--desktop', 'Newest']]) {
    const { page } = await open(`#changes?at=${encodeURIComponent(`${id}/footer.end`)}`, { with: { shared } })
    expect(await page.locator('.ch-by').innerText()).toContain(subject)
    expect(await page.locator('.ch-item[aria-current]').getAttribute('data-in')).toBe(subject === 'Newest' ? 'ffff0006' : 'aaaa0001')
    await page.close()
  }
})

test('in a narrow frame inside another app: a part covers the list, N goes on in it, Escape goes back', async () => {
  const page = await browser.newPage({ viewport: { width: 640, height: 720 } })
  await page.route('**/atlas/diff.json', (r) => r.fulfill({ json: diff }))
  await page.goto(`${files.url}/host/?src=${encodeURIComponent('/?atlas=atlas/&before=before/&host=1#changes')}`)
  const view = page.frameLocator('iframe')
  await view.locator('.ch-item', { hasText: 'Header' }).click()
  await expect.poll(() => view.locator('.ch-name h2').innerText()).toBe('Header')
  expect(await view.locator('.ch-side').isHidden()).toBe(true)
  await page.keyboard.press('n')
  await expect.poll(() => view.locator('.ch-place').innerText()).toMatch(/2 of 4 screens/)
  expect(await view.locator('.ch-side').isHidden()).toBe(true)
  await page.keyboard.press('Escape')
  await view.locator('.ch-side').waitFor()
  await page.close()
})
