import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { chromium } from 'playwright'
import { compare } from '../src/compare.mjs'
import { differ, NOISE } from '../src/differ.mjs'
import { capture } from '../src/engine/capture.mjs'
import { collectParts } from '../src/engine/parts.mjs'
import { lowerBars } from '../src/engine/settle.mjs'
import { collectSpots } from '../src/engine/spots.mjs'
import { problems } from '../src/format.mjs'
import { steady } from '../src/steady.mjs'
import { judge } from '../src/verdict.mjs'

/** @typedef {import('../src/format.mjs').Part} Part */

/** @type {import('playwright').Browser} */
let browser
beforeAll(async () => {
  browser = await chromium.launch()
})
afterAll(() => browser.close())

const WORDS = 'the course opens at noon and every player brings a ball or takes one from the box beside the first hole where'.split(' ')
/** Lines that no two paragraphs have in common. */
const prose = (/** @type {number} */ n, seed = 1) => Array.from({ length: n }, (_, i) => `<p>${Array.from({ length: 28 }, (_, k) => WORDS[(i * 7 + k * (seed + 2) + ((i * k) % 5)) % WORDS.length]).join(' ')}</p>`).join('')
const CSS = `*{box-sizing:border-box}body{margin:0;font:16px/1.5 sans-serif;min-height:100vh;display:flex;flex-direction:column}p{margin:0 0 12px}
  header{background:#234;color:#fff;padding:16px 24px;height:60px}footer{background:#ddd;padding:20px 24px;height:90px}main{flex:1;padding:24px;max-width:760px}`
const site = ({ css = '', header = 'Cornershop <a>Shop</a>', main = prose(4), footer = 'Imprint and privacy', extra = '' } = {}) =>
  `<!doctype html><style>${CSS}${css}</style><header>${header}</header>${extra}<main>${main}</main><footer>${footer}</footer>`

const SIZE = { width: 1000, height: 700 }
/** A page as the capture takes it: the whole of it, as WebP, with its parts. */
async function shoot(/** @type {string} */ html, { scale = 2, named = {}, fold = false, size = SIZE } = {}) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: scale })
  try {
    await page.setContent(html)
    const h = fold ? size.height : await page.evaluate(() => Math.max(innerHeight, document.documentElement.scrollHeight))
    if (!fold) await page.evaluate(lowerBars, h)
    const png = (await page.screenshot({ fullPage: !fold })).toString('base64')
    await page.evaluate(collectSpots, { fold, height: h })
    const { parts, bad, found } = await page.evaluate(collectParts, { named, size: { w: size.width, h }, fold })
    const url = await page.evaluate(async (png) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
      c.getContext('2d')?.drawImage(image, 0, 0)
      return c.toDataURL('image/webp', 0.9)
    }, png)
    return { url, width: size.width, h, parts, bad, found, varies: /** @type {import('../src/format.mjs').Rect[]} */ ([]) }
  } finally {
    await page.close()
  }
}
/** The parts alone, of several pages one after the other. */
async function partsOf(/** @type {string[]} */ ...pages) {
  const page = await browser.newPage({ viewport: SIZE })
  try {
    const out = []
    for (const html of pages) {
      await page.setContent(`<style>body{margin:0;font:16px/20px sans-serif}</style>${html}`)
      const h = await page.evaluate(() => Math.max(innerHeight, document.documentElement.scrollHeight))
      await page.evaluate(collectSpots, { height: h })
      out.push((await page.evaluate(collectParts, { named: {}, size: { w: SIZE.width, h } })).parts)
    }
    return out
  } finally {
    await page.close()
  }
}
/** @typedef {Awaited<ReturnType<typeof shoot>>} Shot */
async function compared(/** @type {(Omit<Shot, 'parts'> & { parts?: Part[] })[]} */ shots, where = false) {
  const page = await browser.newPage()
  try {
    const got = await page.evaluate(`(${differ})(${JSON.stringify(shots)}, ${where})`)
    const { share, ignored, parts, places } = /** @type {any} */ (got)
    return { share, ignored, places, parts, of: Object.fromEntries((parts ?? []).map((/** @type {any} */ p) => [p.key, p.share])) }
  } finally {
    await page.close()
  }
}
const both = async (/** @type {string} */ a, /** @type {string} */ b, o = {}) => compared([await shoot(a, o), await shoot(b, o)])
const bare = (/** @type {Shot} */ { parts, ...s }) => s

describe('the parts of a page', () => {
  const keys = async (/** @type {string} */ html) => (await partsOf(html))[0].map((p) => p.key)
  const bar = 'height:50px;background:#ddd'

  test('header, menu, side bar and footer, the outermost, in whole numbers', async () => {
    const [got] = await partsOf(`<header style="${bar};height:50.4px"><nav>Shop</nav></header><div style="display:flex;height:600px"><nav aria-label="Main menu" style="width:200px">A</nav><main style="flex:1">B</main><aside style="width:100px">C</aside></div>
      <div role="contentinfo" class="site-foot" style="${bar}">D</div>`)
    expect(got).toEqual([
      { key: 'header', name: 'Header', x: 0, y: 0, w: 1000, h: 50 }, { key: 'nav', name: 'Main menu', x: 0, y: 50, w: 200, h: 600 },
      { key: 'aside', name: 'Side bar', x: 900, y: 50, w: 100, h: 600 }, { key: 'footer.site-foot', name: 'Footer', x: 0, y: 650, w: 1000, h: 50 },
    ])
  })

  test('not those of an article, a card or a dialog, and none that cannot be seen', async () => {
    const inner = (/** @type {string} */ tag, style = '') => `<${tag} style="height:300px;${style}"><header style="${bar}">H</header>x<footer style="${bar}">F</footer></${tag}>`
    expect(await keys(inner('article') + inner('section', 'margin-top:20px') + inner('div', 'border:1px solid;margin:20px') + inner('div', 'width:300px') + prose(2))).toEqual([])
    expect(await keys(`<header style="${bar}">H</header><main><header style="${bar}">Title</header><nav>one two</nav>${prose(3)}</main>`)).toEqual(['header'])
    expect(await keys(['display:none', 'opacity:0', 'position:absolute;left:-400px;width:300px'].map((s) => `<nav style="${s}">M</nav>`).join(''))).toEqual([])
    expect(await keys(`<header style="height:680px">all of it</header>`)).toEqual([])
    // One that wraps the whole app, as some libraries do.
    expect(await keys(`<section style="min-height:700px"><header style="${bar}">H</header><nav role="tablist">Tabs</nav></section>`)).toEqual(['header'])
  })

  test('behind a dialog too, but not under one that covers everything', async () => {
    const page = (/** @type {string} */ css) => `<header style="${bar}">H</header><p>x</p><dialog style="${css}">Sure?<footer>Yes</footer></dialog><script>document.querySelector('dialog').showModal()</script>`
    expect(await keys(page('width:300px'))).toEqual(['header'])
    expect(await keys(page('box-sizing:border-box;width:100vw;height:100vh;max-width:none;max-height:none;border:0;background:white'))).toEqual([])
  })

  test('says when something lies over some of it', async () => {
    const page = (/** @type {string} */ extra) => `<header style="${bar}">H</header>${prose(2)}${extra}`
    const over = async (/** @type {string} */ extra) => (await partsOf(page(extra)))[0].map((p) => p.over)
    expect(await over('')).toEqual([undefined])
    // The veil alone is enough.
    expect(await over('<dialog>Sure?</dialog><script>document.querySelector("dialog").showModal()</script>')).toEqual([true])
    expect(await over('<div style="position:fixed;inset:0;background:#0008"></div>')).toEqual([true])
    expect(await over('<div style="position:fixed;top:20px;right:0;width:300px;height:60px;background:#fff">Saved</div>')).toEqual([true])
  })

  test('a key that is the same on every screen and after the next build', async () => {
    const all = [
      ['class="site-header active scrolled is-open css-1x2y3z"', 'header.site-header'],
      ['class="Header_root__a1B2c"', 'header.Header_root'], ['class="_bar_1a2b3_5 kXyZab"', 'header.bar'],
      ['class="site__header site__header--home"', 'header.site__header'], ['class="site-header header-scrolled"', 'header.site-header.header'],
      ['class="flex h-16 md:px-4 bg-white/80 sticky top-0 shadow-sm"', 'header'], ['id="top-bar" class="x1y2z3w4"', 'header#top-bar'], ['id="r-83721"', 'header'],
      ['class="top-bar bottom-nav content-between left-1/2"', 'header.top-bar.bottom-nav'], ['class="v-app-bar mainHeader" data-v-1a2b3c4d', 'header.v-app-bar.mainHeader'],
    ]
    const got = await partsOf(...all.map(([attributes]) => `<header ${attributes} style="${bar}">H</header>`))
    all.forEach(([attributes, says], i) => expect(got[i].map((p) => p.key), attributes).toEqual([says]))
    expect(await keys(`<nav class="menu" style="${bar}">A</nav><p>x</p><nav class="menu" style="${bar}">B</nav>`)).toEqual(['nav.menu', 'nav.menu:2'])
  })

  test('what the config names, and names that are nothing', async () => {
    const got = await shoot(`<style>body{margin:0}</style><div class="app-bar" style="${bar}">A</div>${prose(2)}`, { named: { 'Top bar': '.app-bar', Gone: '.gone', Wrong: 'p[[' } })
    expect(got.parts).toEqual([{ key: 'Top bar', name: 'Top bar', x: 0, y: 0, w: 1000, h: 50 }])
    expect([got.bad, got.found]).toEqual([['Wrong'], ['Top bar']])
  })

  test('a bar at the lower edge is where the picture has it', async () => {
    const got = await shoot(`<style>body{margin:0}</style><div style="height:1500px">x</div><nav style="position:fixed;bottom:0;left:0;right:0;${bar}">M</nav>`)
    expect(got.parts).toEqual([{ key: 'nav', name: 'Menu', x: 0, y: 1450, w: 1000, h: 50 }])
  })
})

describe('comparing by parts', () => {
  test.each([['a page as high as the window', 3], ['a longer one', 24]])('a header that grew moves nothing: %s', async (_, n) => {
    const main = prose(n)
    const [a, b] = [await shoot(site({ main })), await shoot(site({ main, css: 'header{height:80px}' }))]
    const got = await compared([a, b])
    expect(got.share).toBeLessThanOrEqual(NOISE)
    expect(got.of.header).toBeGreaterThan(10)
    expect(got.of.footer).toBeLessThanOrEqual(NOISE)
    // As a whole it is another picture, and so it is when one of the captures is from before there were parts.
    const whole = await compared([bare(a), bare(b)])
    expect(whole.share).toBeGreaterThan(1)
    expect(whole.parts).toBeUndefined()
    expect(await compared([bare(a), b])).toEqual(whole)
    expect(await compared([a, bare(b)])).toEqual(whole)
  })

  test.each([1, 2, 3])('nor does one that grew by an odd or a broken number, at %d pixels to one', async (scale) => {
    for (const height of [61, 72.6, 79.25]) {
      const got = await both(site({ main: prose(12) }), site({ main: prose(12), css: `header{height:${height}px}` }), { scale })
      expect(got.share, String(height)).toBeLessThanOrEqual(NOISE)
      expect(got.of.footer, String(height)).toBeLessThanOrEqual(NOISE)
      // One plain row more may as well be a rounding.
      if (height > 61) expect(got.of.header, String(height)).toBeGreaterThan(NOISE)
    }
  })

  test('one that lies over the page, and what stands in the middle of the window', async () => {
    const over = 'header{position:fixed;inset:0 0 auto;z-index:1}main{padding-top:100px}'
    expect((await both(site({ css: over, main: prose(12) }), site({ css: `${over}header{height:84px}`, main: prose(12) }))).share).toBeLessThanOrEqual(NOISE)
    const login = 'main{display:grid;place-content:center;width:400px;margin:auto}'
    expect((await both(site({ css: login, main: '<h1>Sign in</h1><button>Go in</button>' }), site({ css: `${login}header{height:80px}`, main: '<h1>Sign in</h1><button>Go in</button>' }))).share).toBeLessThanOrEqual(NOISE)
    const dialog = '<h1>Orders</h1><dialog style="width:400px;height:200px">Really?</dialog><script>document.querySelector("dialog").showModal()</script>'
    expect((await both(site({ main: dialog }), site({ main: dialog, css: 'header{height:80px}' }))).share).toBeLessThanOrEqual(NOISE)
    const chat = '<b style="position:fixed;right:20px;bottom:120px;padding:20px;background:#c33;color:#fff">Chat</b>'
    expect((await both(site({ main: prose(2) + chat }), site({ main: prose(2) + chat, css: 'header{height:80px}' }))).share).toBeLessThanOrEqual(NOISE)
  })

  test('a real change beside a header that grew is still one', async () => {
    const main = prose(12)
    const grown = 'header{height:80px}'
    const [, second] = main.split('</p>')
    for (const [what, other] of Object.entries({
      'a word': main.replace('noon', 'dawn'), 'a line gone': main.replace(`${second}</p>`, ''), 'a line gone, its space not': main.replace(`${second}</p>`, `${second.replace('<p>', '<p style="visibility:hidden">')}</p>`),
      'the last line gone': main.slice(0, main.lastIndexOf('<p>')), 'a button more': `${main}<button style="background:#06c;color:#fff">Pay</button>`,
    })) expect((await both(site({ main }), site({ main: other, css: grown }))).share, what).toBeGreaterThan(NOISE)
  })

  const grown = 'header{height:100px}'
  /** A menu at the side, as tall as the page: `used` is how high the block in it is. */
  const shell = (/** @type {number} */ used, main = prose(9), foot = '') => `<!doctype html><style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 sans-serif}.app{display:flex;min-height:100vh}.app>nav{width:220px;background:#eee;padding:20px;display:flex;flex-direction:column}main{flex:1;padding:24px}p{margin:0 0 12px}</style>
    <div class="app"><nav>Storage<i style="width:60px;height:${used}px;background:#06c"></i>${foot}</nav><main>${main}</main></div>`

  test('a plain block that grew by less than the header, and a switch as far from the next as the header grew', async () => {
    const chart = (/** @type {number[]} */ ...bars) => `<h1>Sales</h1><div style="display:flex;align-items:flex-end;gap:20px;height:260px">${bars.map((h) => `<div style="width:80px;height:${h}px;background:#06c"></div>`).join('')}</div>${prose(3)}`
    const list = (/** @type {number} */ on) => Array.from({ length: 6 }, (_, i) => `<div style="height:40px"><i style="display:block;width:48px;height:24px;background:${i < on ? '#0a0' : '#ccc'}"></i></div>`).join('') + prose(3)
    // On a page that is nearly empty the ground around it is the same nearly everywhere.
    const alone = (/** @type {number} */ h) => `<div style="display:flex;align-items:flex-end;height:260px"><div style="width:40px;height:${h}px;background:#06c"></div></div>`
    for (const [what, a, b] of [['bars', chart(100, 150, 60, 200), chart(135, 185, 95, 215)], ['one switch more', list(2), list(3)], ['one bar alone', alone(100), alone(135)]]) {
      const got = await both(site({ main: a }), site({ main: b, css: grown }))
      expect(got.share, what).toBeGreaterThan(NOISE)
      // No more of it than beside a header that stayed.
      expect(got.share, what).toBeLessThanOrEqual((await both(site({ main: a }), site({ main: b }))).share + NOISE)
    }
    const longer = `${prose(9)}<p style="height:150px"></p>`
    expect((await both(shell(200), shell(290, longer))).of.nav).toBeGreaterThan(1)
    // What stands at the menu's lower end went down with it.
    const user = '<b style="margin-top:auto">Ada Lovelace<br>Sign out</b>'
    for (const more of [130, 150, 300]) expect((await both(shell(200, prose(9), user), shell(200, `${prose(9)}<p style="height:${more}px"></p>`, user))).of.nav, String(more)).toBeLessThanOrEqual(NOISE)
  })

  test('a banner right under a header that grew or shrank by its height', async () => {
    const banner = (/** @type {string} */ text) => `<div style="height:40px;background:#c22;color:#fff;padding:8px 24px">${text}</div>`
    for (const text of ['Payment failed: update your card today', '']) {
      const [low, high] = [await shoot(site({ main: prose(6), extra: banner(text) })), await shoot(site({ main: prose(6), css: grown }))]
      expect((await compared([low, high])).share).toBeGreaterThan(1)
      expect((await compared([high, low])).share).toBeGreaterThan(1)
    }
    // Empty space there is none, also where something begins right below it.
    const over = 'header{position:fixed;inset:0 0 auto;z-index:1}main{max-width:none;padding:80px 0 24px}'
    const card = `<div style="height:200px;background:#06c"></div>${prose(6)}`
    expect((await both(site({ css: over, main: card }), site({ css: `${over}header{height:80px}`, main: card }))).share).toBeLessThanOrEqual(NOISE)
  })

  test('a plain block more or less at the end of a page is no empty space', async () => {
    const css = 'main{max-width:none;padding-bottom:0}'
    const [a, b] = [await shoot(site({ main: prose(16), css })), await shoot(site({ main: `${prose(16)}<div style="height:300px;background:#111;margin:0 -24px"></div>`, css }))]
    for (const pair of [[a, b], [b, a]]) expect(await compared(pair)).toMatchObject({ share: expect.closeTo(23, 0), of: { header: 0, footer: 0 } })
    const c = await shoot(site({ main: `${prose(16)}<div style="height:300px"></div>`, css }))
    for (const pair of [[a, c], [c, a]]) expect((await compared(pair)).share).toBe(0)
  })

  test('something new where a side bar has been', async () => {
    const page = (/** @type {number} */ entries, box = '') => `<!doctype html><style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 sans-serif}.app{display:flex;align-items:flex-start}.app>div{width:240px}aside{background:#eee;padding:20px;border:1px solid #999}main{flex:1;padding:24px}p{margin:0 0 12px}</style>
      <div class="app"><div>${entries ? `<aside>${Array.from({ length: entries }, (_, i) => `<div style="height:40px">Entry ${i}</div>`).join('')}</aside>` : ''}${box}</div><main>${prose(9)}</main></div><footer style="height:90px;background:#ddd">Imprint</footer>`
    const box = '<div style="margin-top:20px;background:#fc0;height:80px;padding:10px">Your trial ends today.</div>'
    const [ten, six] = [await shoot(page(10)), await shoot(page(6))]
    for (const [pair, of] of /** @type {[Shot[], number][]} */ ([[[ten, six], 1], [[six, ten], 1], [[ten, await shoot(page(0))], 99]])) {
      const got = await compared(pair)
      expect(got.share).toBeLessThanOrEqual(NOISE)
      expect(got.of.aside).toBeGreaterThan(of)
    }
    const said = await shoot(page(6, box))
    for (const pair of [[ten, said], [said, ten], [ten, await shoot(page(0, box))]]) expect((await compared(pair)).share).toBeGreaterThan(1)
  })

  test('what stands beside a bar in the middle is not the bar’s', async () => {
    const page = (/** @type {string} */ item, side = 'Balance 20') => `<!doctype html><style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 sans-serif}nav{position:fixed;left:20%;right:20%;top:10px;height:60px;background:#234;color:#fff;border-radius:30px;padding:16px}main{padding:90px 24px}</style>
      <nav>Home ${item}</nav><b style="position:absolute;top:20px;right:20px">${side}</b><main>${prose(3)}</main>`
    const a = await shoot(page('Orders'))
    const item = await compared([a, await shoot(page('Bookings'))])
    expect(item.share).toBe(0)
    expect(item.of.nav).toBeGreaterThan(NOISE)
    const side = await compared([a, await shoot(page('Orders', 'BLOCKED'))], true)
    expect(side).toMatchObject({ share: expect.any(Number), of: { nav: 0 } })
    expect(side.share).toBeGreaterThan(NOISE)
    expect(side.places.every((/** @type {any} */ p) => p.x > 800 && p.y < 60)).toBe(true)
  })

  test('landmarks that are new, with the same pixels, are no change', async () => {
    const plain = (/** @type {string} */ html) => html.replace(/(<\/?)(header|footer)>/g, (_, open, name) => `${open}${open === '<' ? `div class="${name}"` : 'div'}>`).replace(/(header|footer)\{/g, '.$1{')
    const [a, b] = [await shoot(plain(site())), await shoot(site({ main: prose(4).replace('noon', 'dawn') }))]
    expect([a.parts.length, b.parts.length]).toEqual([0, 2])
    const got = await compared([a, b])
    expect(got).toEqual(await compared([bare(a), bare(b)]))
    expect(got.share).toBeLessThan(1)
  })

  test('a footer that changed, that grew, that is new', async () => {
    const [a, text, grown] = [await shoot(site()), await shoot(site({ footer: 'Imprint, privacy and jobs' })), await shoot(site({ css: 'footer{height:150px}' }))]
    for (const b of [text, grown]) {
      const got = await compared([a, b])
      expect(got).toMatchObject({ share: 0, of: { header: 0 } })
      expect(got.of.footer).toBeGreaterThan(NOISE)
    }
    // A page shorter than the window ends in empty space, and a footer that grew takes it up.
    const phone = { size: { width: 390, height: 844 } }
    const short = 'body{display:block;min-height:0}main{height:560px}'
    const [had, has] = [await shoot(site({ css: short, main: '<p>One line</p>' }), phone), await shoot(site({ css: `${short}footer{height:260px}`, main: '<p>One line</p>' }), phone)]
    for (const pair of [[had, has], [has, had]]) expect((await compared(pair)).share).toBe(0)
    const none = await shoot(site({ css: 'footer{display:none}' }))
    expect(await compared([none, a])).toMatchObject({ share: 0, of: { header: 0, footer: 100 } })
    expect(await compared([a, none])).toMatchObject({ share: 0, of: { header: 0, footer: 100 } })
  })

  test('a menu at the side, from top to bottom and beside the header', async () => {
    const page = (/** @type {{ item?: string, high?: number, main?: string }} */ { item = 'Orders', high = 60, main = prose(5) }) => `<!doctype html><style>${CSS}body{display:block}.app{display:flex;min-height:100vh}.app>nav{width:220px;background:#eee;padding:20px;border-right:1px solid #999}
      .app>div{flex:1}header{height:${high}px}</style><div class="app"><nav>Home<br>${item}<br>Players</nav><div><header>Cornershop</header><main>${main}</main></div></div>`
    const a = await shoot(page({}))
    expect(a.parts.map((p) => p.key)).toEqual(['nav', 'header'])
    const item = await compared([a, await shoot(page({ item: 'Bookings' }))])
    expect(item).toMatchObject({ share: 0, of: { header: 0 } })
    expect(item.of.nav).toBeGreaterThan(NOISE)
    const high = await compared([a, await shoot(page({ high: 90 }))])
    expect([high.share, high.of.nav]).toEqual([0, 0])
    expect(high.of.header).toBeGreaterThan(NOISE)
    // The page got longer, and the menu with it.
    const long = await compared([a, await shoot(page({ main: prose(30) }))])
    expect(long.share).toBeGreaterThan(1)
    expect(long.of).toEqual({ nav: 0, header: 0 })
  })

  test('a box in the content that was pushed down hides nothing', async () => {
    const box = '<aside style="width:500px;height:120px;background:#fda">Good to know</aside>'
    const got = await both(site({ css: 'main{display:contents}', main: `${prose(2)}${box}` }), site({ css: 'main{display:contents}', main: `${prose(2)}<h2>New here</h2>${box}` }))
    expect(got.share).toBeGreaterThan(NOISE)
  })

  test('a header whose class was renamed is still the header', async () => {
    const page = (/** @type {string} */ c) => site().replace('<header>', `<header class="${c}">`)
    expect(await both(page('top-bar'), page('app-bar'))).toMatchObject({ share: 0, of: { 'header.app-bar': 0 } })
    // Two of a kind on one side: nobody knows which one it was.
    const [a, b] = [await shoot(page('one')), await shoot(site({ extra: '<nav class="second" style="height:40px;background:#eee">M</nav>' }))]
    const got = await compared([a, { ...b, parts: b.parts.map((p) => ({ ...p, key: p.key.replace(/^nav/, 'header') })) }])
    expect(got.of).toEqual({ header: 100, 'header.second': 100, footer: 0, 'header.one': 100 })
  })

  test('boxes that vary, inside a part too, and across its edge as one', async () => {
    const [a, b] = [await shoot(site({ header: 'Order 1111' })), await shoot(site({ header: 'Order 2222' }))]
    expect((await compared([a, b])).of.header).toBeGreaterThan(NOISE)
    expect(await compared([{ ...a, varies: [{ x: 0, y: 0, w: 400, h: 60 }] }, b])).toMatchObject({ share: 0, ignored: 1, of: { header: 0 } })
    const c = await shoot(site({ header: 'Order 2222', main: prose(4).replace('noon', 'dawn') }))
    expect(await compared([{ ...a, varies: [{ x: 0, y: 0, w: 1000, h: 300 }] }, c])).toMatchObject({ share: 0, ignored: 1, of: { header: 0 } })
  })

  test('the places are those of the later picture, inside parts and below them', async () => {
    const [a, b] = [await shoot(site({ footer: 'Imprint' })), await shoot(site({ css: 'header{height:80px;line-height:28px}', main: prose(4).replace('noon', 'dawn'), footer: 'Privacy' }))]
    const { places } = await compared([a, b], true)
    const footer = b.parts.find((p) => p.key === 'footer')
    const inside = (/** @type {number} */ from, /** @type {number} */ to) => places.filter((/** @type {any} */ p) => p.y >= from && p.y + p.h <= to)
    expect(inside(0, 80).length).toBeGreaterThan(0)
    // The first paragraph, 24 pixels under the header, two lines high.
    expect(inside(104, 152).length).toBeGreaterThan(0)
    expect(inside(80, footer?.y ?? 0)).toEqual(inside(104, 152))
    expect(inside(footer?.y ?? 0, b.h).length).toBeGreaterThan(0)
  })

  test('the same file is the same without a look, and says so of its parts', async () => {
    const a = await shoot(site())
    const { of, ...got } = await compared([a, a], true)
    expect(got).toEqual({ share: 0, ignored: 0, places: [], parts: [{ key: 'header', name: 'Header', share: 0, whole: 0 }, { key: 'footer', name: 'Footer', share: 0, whole: 0 }] })
  })
})

describe('a shared part that differs far more on one screen', () => {
  /** The verdict on screens as high as these, with a part that differs by so many percent of its own pixels. */
  const told = (/** @type {[h: number, share: number, part: number][]} */ ...all) => {
    const screens = all.map(([h], i) => ({ id: `p${i}--d`, screen: `p${i}`, device: 'd', journey: null, n: 0, size: { w: 1000, h } }))
    const atlas = /** @type {any} */ ({ screens, failed: [] })
    return judge(atlas, atlas).diff(new Map(all.map(([h, share, part], i) => [`p${i}--d`, { share: 0, ignored: 0, parts: [{ key: 'nav', name: 'Menu', share, whole: (share * part) / h }] }])))
  }
  const changed = (/** @type {ReturnType<typeof told>} */ d) => d.screens.filter((s) => s.state === 'changed').map((s) => s.id)

  test('is that screen’s own, and shared by the others', () => {
    const d = told([700, 0.35, 60], [700, 6.87, 60], [900, 0.4, 60], [700, 0, 60])
    expect(changed(d)).toEqual(['p1--d'])
    expect(d.screens[1]).not.toHaveProperty('parts')
    expect(d.shared).toEqual([{ key: 'nav', name: 'Menu', device: 'd', screens: ['p0--d', 'p2--d'], changed: 0.4 }])
    // Of two nobody knows which one is the usual.
    const two = told([700, 0.35, 60], [700, 6.87, 60])
    expect([two.shared, changed(two)]).toEqual([undefined, ['p1--d']])
    expect(changed(told([700, 5, 60], [700, 5, 60]))).toEqual([])
  })

  test('is not when only its height makes the number larger', () => {
    // A new entry in a menu as tall as the page, and another colour for all of it.
    expect(changed(told([700, 2, 700], [3500, 0.4, 3500], [3500, 0.4, 3500]))).toEqual([])
    expect(changed(told([700, 100, 700], [700, 100, 700], [3500, 100, 3500]))).toEqual([])
  })
})

describe('the screen a shared part is shown on', () => {
  test('is one where nothing lies over it, in either capture', () => {
    const bar = { key: 'header', name: 'Header', x: 0, y: 0, w: 1000, h: 50 }
    const screen = (/** @type {string} */ id, over = false) => ({ id, screen: id, device: 'desktop', journey: id, n: 0, size: { w: 1000, h: 700 }, parts: [{ ...bar, ...(over ? { over: true } : {}) }] })
    const atlas = (/** @type {any[]} */ screens, /** @type {string} */ commit) => /** @type {any} */ ({ capturedAt: commit, commit, branch: null, screens, failed: [] })
    const ids = ['asks', 'asked', 'free']
    const { diff } = judge(atlas(ids.map((id) => screen(id, id === 'asked')), 'a'), atlas(ids.map((id) => screen(id, id === 'asks')), 'b'))
    const found = new Map(ids.map((id) => [id, { share: 0, ignored: 0, parts: [{ key: 'header', name: 'Header', share: 3, whole: 1 }] }]))
    expect(diff(found).shared?.[0].screens).toEqual(['free', 'asks', 'asked'])
  })
})

describe('from the capture to diff.json', () => {
  /** @type {string} */
  let tmp
  /** @type {{ header: string, footer: string, css: string, only: string, text: string }} */
  let app
  let times = 0
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    if (path === '/favicon.ico') return void res.writeHead(404).end()
    const { css, header, footer, only, text } = app
    res.writeHead(200, { 'content-type': 'text/html' }).end(site({
      css, header: header + (path === '/p1' ? only : ''), footer: footer.replace('#', () => String(++times)), main: `<h1>${path === '/p2' ? text : path}</h1>${prose(3, Number(path.slice(2)))}`,
    }))
  })
  const IDS = ['p1', 'p2', 'p3', 'p4']
  const plain = { header: 'Cornershop', footer: 'Imprint', css: '', only: '', text: 'Two' }
  const config = (o = {}) => ({
    product: 'P', base: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`, audit: false, devices: { desktop: { label: 'Desktop', width: 1000, height: 700 }, phone: { label: 'Phone', width: 390, height: 700 } },
    areas: [{ id: 'a', name: 'A' }], screens: IDS.map((id) => ({ id, title: id, area: 'a', group: 'G', path: `/${id}` })), ...o,
  })
  const take = async (/** @type {string} */ name, /** @type {Partial<typeof app>} */ o = {}, more = {}) => {
    app = { ...plain, ...o }
    /** @type {string[]} */
    const lines = []
    const { atlas } = await capture(config(more), { out: join(tmp, name), log: (l) => lines.push(l) })
    return { atlas, lines, out: join(tmp, name) }
  }
  const all = (/** @type {string} */ device) => IDS.map((id) => `${id}--${device}`)
  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'atlas-parts-'))
    await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)))
    const { atlas } = await take('before')
    expect(problems(atlas)).toEqual([])
    expect(atlas.screens.map((s) => s.parts?.map((p) => p.key))).toEqual(atlas.screens.map(() => ['header', 'footer']))
  })
  afterAll(() => {
    server.closeAllConnections()
    server.close()
    rmSync(tmp, { recursive: true, force: true })
  })

  test('a changed footer is one entry for each device, and no screen changed', async () => {
    const { out } = await take('footer', { footer: 'Imprint and jobs' })
    const diff = await compare(join(tmp, 'before'), out)
    expect(diff.screens).toHaveLength(8)
    for (const s of diff.screens) expect(s).toEqual({ id: s.id, state: 'same', changed: 0, parts: ['footer'] })
    expect(diff.shared).toEqual(['desktop', 'phone'].map((device) => ({ key: 'footer', name: 'Footer', device, screens: all(device), changed: expect.any(Number) })))
    expect(JSON.parse(readFileSync(join(out, 'diff.json'), 'utf8'))).toEqual(diff)
  })

  test('what only one screen has in its header is that screen’s own, beside a grown one', async () => {
    const one = await compare(join(tmp, 'before'), (await take('one', { only: ' <b>3 new messages</b>', text: 'Another title' })).out)
    expect(one.shared).toBeUndefined()
    expect(one.screens.filter((s) => s.state !== 'same').map((s) => s.id)).toEqual(['p1--desktop', 'p1--phone', 'p2--desktop', 'p2--phone'])
    const beyond = await compare(join(tmp, 'before'), (await take('beyond', { header: 'Cornershop Jobs', only: ' <b style="background:#c00">Session expired, sign in again</b>' })).out)
    expect(beyond.screens.filter((s) => s.state !== 'same').map((s) => s.id)).toEqual(['p1--desktop', 'p1--phone'])
    expect(beyond.shared?.map((p) => [p.key, p.screens])).toEqual(['desktop', 'phone'].map((device) => ['header', all(device).slice(1)]))
    const grown = await compare(join(tmp, 'before'), (await take('grown', { css: 'header{height:80px}', text: 'Another title' })).out)
    expect(grown.shared?.map((p) => [p.key, p.screens.length])).toEqual([['header', 4], ['header', 4]])
    expect(grown.screens.filter((s) => s.state !== 'same').map((s) => s.id)).toEqual(['p2--desktop', 'p2--phone'])
  })

  test('`parts` in the config: false, and a name for nothing', async () => {
    const { desktop } = config().devices
    const off = await take('off', {}, { devices: { desktop }, parts: false })
    expect(off.atlas.screens.some((s) => 'parts' in s)).toBe(false)
    const { atlas, lines } = await take('named', {}, { devices: { desktop }, parts: { Title: 'h1', Gone: '.gone', Wrong: 'p[[' } })
    expect(atlas.screens[0].parts?.map((p) => p.key)).toEqual(['header', 'Title', 'footer'])
    expect(lines.filter((l) => l.startsWith('! parts'))).toEqual(['! parts: the browser does not understand the selector p[[, so Wrong is left out', '! parts: found on no screen: Gone'])
    await expect(take('bad', {}, { parts: ['.x'] })).rejects.toThrow(/parts is a selector for each name/)
  })

  test('steady names what differs in a part all screens share', async () => {
    const { desktop } = config().devices
    const { out } = await take('restless', { footer: '<span class="visitor" style="font-size:30px">Guest number #</span>' }, { devices: { desktop } })
    const got = await steady(config({ devices: { desktop } }), { out, root: tmp, log: () => {} })
    expect(got.restless.map((s) => s.id)).toEqual(all('desktop'))
    expect(got.restless.every((s) => s.changed > 0 && s.by.includes('.visitor'))).toBe(true)
    expect(got.culprits.map((c) => c.selector)).toEqual(['.visitor'])
  })
})
