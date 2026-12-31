import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { chromium } from 'playwright'
import { differ, NOISE, sourcesOf } from '../src/differ.mjs'
import { collectSpots } from '../src/engine/spots.mjs'
import { boxes, collectVaries, MOST, oneOf, varyingRules, whole } from '../src/engine/varies.mjs'
import { excerpt, nameThem } from '../src/steady.mjs'

/** @type {import('playwright').Browser} */
let browser
beforeAll(async () => {
  browser = await chromium.launch()
})
afterAll(() => browser.close())

const now = new Date('2026-12-24T12:47:00Z')
const base = 'http://127.0.0.1:47600'
/** What the rules find in a text, each one as `rule: match`. */
function found(/** @type {string} */ text, locale = 'de-DE') {
  /** @type {string[]} */
  const out = []
  for (const { name, source, flags } of varyingRules({ locale, base, now }))
    text = text.replace(new RegExp(source, flags), (m) => (out.push(`${name}: ${m}`), '\u0000'.repeat(m.length)))
  return out
}

describe('the rules', () => {
  test.each([
    ['um 12:47 Uhr', 'time: 12:47 Uhr'],
    ['läuft um 13:13 ab.', 'time: 13:13'],
    ['12:47:03', 'time: 12:47:03'],
    ['9:05 Uhr', 'time: 9:05 Uhr'],
    ['12.47 Uhr', 'time: 12.47 Uhr'],
    ['at 9:05 PM today', 'time: 9:05 PM'],
    ['(9:05 p.m.)', 'time: 9:05 p.m.'],
    ['am 24.12.2026.', 'date: 24.12.2026'],
    ['3.1.2027', 'date: 3.1.2027'],
    ['24.12.26, 13:16', 'date: 24.12.26, 13:16'],
    ['24.12.2026 um 18:00 Uhr', 'date: 24.12.2026 um 18:00 Uhr'],
    ['Mi, 25.11.', 'date: Mi, 25.11.'],
    ['seit 24.12. offen', 'date: 24.12.'],
    ['24. Dezember 2026', 'date: 24. Dezember 2026'],
    ['Donnerstag, 24. Dezember', 'date: Donnerstag, 24. Dezember'],
    ['24. Dez. 2026', 'date: 24. Dez. 2026'],
    ['Dec 24', 'date: Dec 24'],
    ['Thursday, December 24, 2026 at 9:05 PM', 'date: Thursday, December 24, 2026 at 9:05 PM'],
    ['24 December 2026', 'date: 24 December 2026'],
    ['DEC 24', 'date: DEC 24'],
    ['12/24/2026', 'date: 12/24/2026'],
    ['2026-12-24', 'date: 2026-12-24'],
    ['2026-12-24T12:47:03.120Z', 'date: 2026-12-24T12:47:03.120Z'],
    ['vor 5 Minuten', 'ago: vor 5 Minuten'],
    ['Vor einer Stunde', 'ago: Vor einer Stunde'],
    ['vor 5 Min.', 'ago: vor 5 Min.'],
    ['vor etwa 2 Std', 'ago: vor etwa 2 Std'],
    ['Gerade eben', 'ago: Gerade eben'],
    ['5 min ago', 'ago: 5 min ago'],
    ['an hour ago', 'ago: an hour ago'],
    ['3d ago', 'ago: 3d ago'],
    ['Just now', 'ago: Just now'],
    ['my1iwg4b7@atlas.test', 'id: my1iwg4b7'],
    ['strand-88x14h81', 'id: 88x14h81'],
    ['obstacle=5p7igmd5ow8h', 'id: 5p7igmd5ow8h'],
    ['AlEZFyhWfDGV0TiAAtp2wsH', 'id: AlEZFyhWfDGV0TiAAtp2wsH'],
    ['1b4e28ba-2fa1-11d2-883f-0016d3cca427', 'id: 1b4e28ba-2fa1-11d2-883f-0016d3cca427'],
    ['deadbeefcafe12345678', 'id: deadbeefcafe12345678'],
    ['Code V1StGXR8_Z5jdHi6B-myT.', 'id: V1StGXR8_Z5jdHi6B-myT'],
    ['-x7Kq2_mWp9LsT4vRz8Yb', 'id: -x7Kq2_mWp9LsT4vRz8Yb'],
    ['aBqX7kLmZ2', 'id: aBqX7kLmZ2'],
    ['http://127.0.0.1:47600/g/aqiag317rv7b', 'address: http://127.0.0.1:47600/g/aqiag317rv7b'],
    ['localhost:5173/login', 'address: localhost:5173/login'],
  ])('%s', (text, says) => expect(found(text)).toEqual([says]))

  test.each([
    // ratios, scores, versions, prices, sizes
    '3:2', '16:9', '16:10', '18/18', '12/24', '0/80', '1.2.3', 'v2.12.26', '10.11.2.26', '12.50', '12,50 €', '1.234,50', '24.12', '5:3 im Elfmeterschießen',
    '1920x1080', '100%', '+49 170 1234567', '192.168.10.12', 'Maßstab 1:25', 'Joh 3:16',
    // times that somebody wrote down
    'Mo bis Fr 10:00–18:00 Uhr', '9:41', '20:15',
    // dates of another time, chapters, and words
    '24.12.2019', '24. Dezember 1998', 'December 24, 2012', '§ 3.1. Haftung', '2026', 'Dezember', 'Ende 2026', 'May I', 'ab 2.500 Gästen',
    'in 5 Minuten startklar', 'in 2 minutes', 'vor dem Loch', 'vor Ort', 'just nowhere', 'ago', 'mindestens 5 Minuten',
    // words with a number behind them, or in them
    'Cornershop2026', 'Bahnnummer12', '12345678mm', 'covid19test', 'Windows11Pro', 'mp3player', 'e2edemoorg', 'internationalization', 'A4', 'DE89370400440532013000',
    'https://example.org/shop', 'corner-shop.example/preise',
    // sizes, durations, and names of things
    'Cola 12x330ml', 'Table 120x80x40cm', 'Banner 1920x1080px', '2h30m15s', '10h30min', '1080p60fps', 'RTX4070Ti', 'WH1000XM5', 'H1N1Virus', 'Q4FY2026', 'iPhone15Pro',
    'Samsung-Galaxy-S24-Ultra', 'Cornershop-Turnier-2026-Finale', 'IMG_20240512_123456-edited', 'base64EncodeUtf8String', 'MacBookPro16Zoll2026',
  ])('leaves alone: %s', (text) => expect(found(text)).toEqual([]))

  test('other languages', () => {
    expect(found('le 24 décembre 2026 à midi', 'fr-FR')).toEqual(['date: 24 décembre 2026'])
    expect(found('il y a 5 minutes', 'fr-FR')).toEqual(['ago: il y a 5 minutes'])
    expect(found('24 de diciembre de 2026, 9:05', 'es-ES')).toEqual(['date: 24 de diciembre de 2026, 9:05'])
    expect(found('2026年12月24日', 'ja-JP')).toEqual(['date: 2026年12月24日'])
    // In English a dot at the end of 12.10 ends the sentence.
    expect(found('It costs 12.10.', 'en-US')).toEqual([])
  })

  test('no space around it, a dot in the time, words for the half of the day', () => {
    expect(found('2026年12月24日に更新', 'ja-JP')).toEqual(['date: 2026年12月24日'])
    expect(found('12:47に更新、5分前', 'ja-JP')).toEqual(['time: 12:47', 'ago: 5分前'])
    expect(found('5分钟前更新于12:47', 'zh-CN')).toEqual(['time: 12:47', 'ago: 5分钟前'])
    expect(found('오후 9:05에', 'ko-KR')).toEqual(['time: 오후 9:05'])
    expect(found('kl. 12.47', 'da-DK')).toEqual(['time: 12.47'])
    expect(found('24.12.2026 12.47', 'fi-FI')).toEqual(['date: 24.12.2026 12.47'])
    expect(found('12.47 kr, 12.30, v2.12, 1.12.47.3', 'da-DK')).toEqual([])
    expect(found('12.47', 'de-DE')).toEqual([])
  })

  test('hold in every language, and for any address', () => {
    const all = 'af am ar bg bn ca cs cy da de de-CH el en-CA en-GB es es-CL et eu fa fi fr fr-CA ga he hi hr hu id is it ja ka ko ky lt lv mn ms nb nl nl-NL pl pt pt-BR pt-PT ro ru si sk sl sr sv sv-SE sw ta te th tr uk ur uz vi zh-CN zh-TW zu'.split(' ')
    for (const locale of all) {
      for (const { name, source, flags } of varyingRules({ locale, base: 'http://my-app.localhost:47600', now })) expect(() => new RegExp(source, flags), `${locale} ${name}`).not.toThrow()
      // Its own way to write a date, whatever that is. Another calendar has another year.
      const said = new Intl.DateTimeFormat(locale, { dateStyle: 'long', calendar: 'gregory', numberingSystem: 'latn' }).format(now)
      if (!/^(fa|th)/.test(locale)) expect(found(said, locale), `${locale} ${said}`).toEqual([expect.stringMatching(/^date: .*2026/)])
    }
    expect(found('24-12-2026, há', 'nl-NL')).toEqual(['date: 24-12-2026'])
    const [address] = varyingRules({ base: 'http://my-app.localhost:47600' })
    expect('at http://my-app.localhost:47600/x now'.match(new RegExp(address.source, address.flags))).toEqual(['http://my-app.localhost:47600/x'])
  })

  test('a form that cannot be read costs itself, not the others', () => {
    expect(oneOf(['a', '\\-', 'b'])).toBe('(?:a|b)')
    expect('x'.match(new RegExp(oneOf(['(']), 'u'))).toBe(null)
  })

  test('random ids are seldom missed in both of two captures', () => {
    const [abc, digits] = ['abcdefghijklmnopqrstuvwxyz', '0123456789']
    let seed = 7
    const random = (/** @type {string} */ of, /** @type {number} */ n) => Array.from({ length: n }, () => of[(seed = (seed * 48271) % 2147483647) % of.length]).join('')
    const { source, flags } = varyingRules({}).find((r) => r.name === 'id') ?? { source: '', flags: '' }
    const missed = (/** @type {string} */ of, /** @type {number} */ n) => {
      const ids = Array.from({ length: 4000 }, () => random(of, n))
      return ids.filter((id) => id.match(new RegExp(source, flags))?.[0] !== id).length / ids.length
    }
    const base62 = abc + abc.toUpperCase() + digits
    expect(missed(`${base62}_-`, 21)).toBeLessThan(0.1)
    expect(missed(base62, 10)).toBeLessThan(0.37)
    expect(missed(abc + digits, 10)).toBeLessThan(0.3)
    expect(missed('0123456789abcdef', 12)).toBeLessThan(0.02)
  })

  test('take no longer over text made to hold them up', () => {
    for (const text of ['1'.repeat(5000), 'aA'.repeat(2500), 'a1'.repeat(2500), '1h'.repeat(2500), `aB1${'-'.repeat(5000)}`, 'Ab1-'.repeat(1200), 'Abc'.repeat(1700)]) {
      const from = performance.now()
      found(`${text}é!`, 'da-DK')
      expect(performance.now() - from, text.slice(0, 8)).toBeLessThan(1500)
    }
  })
})

/** The marks on a page of its own, rounded. */
async function marks(/** @type {string} */ body, selectors = /** @type {string[]} */ ([]), rules = varyingRules({ locale: 'de-DE', base, now })) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
  try {
    await page.setContent(`<style>body{margin:0;font:16px/20px monospace}</style>${body}`)
    await page.evaluate(collectSpots, { height: 600 })
    const got = await page.evaluate(collectVaries, { rules, selectors })
    return { ...got, marks: got.marks.map((m) => ({ ...m, x: Math.round(m.x), y: Math.round(m.y), w: Math.round(m.w), h: Math.round(m.h) })) }
  } finally {
    await page.close()
  }
}
const QR = '<svg width="120" height="120"><rect width="120" height="120"/></svg>'

describe('the boxes', () => {
  test('around the words alone, also when a framework wrote them in pieces', async () => {
    const [m, ...more] = (await marks('<p style="margin:0;width:800px">abcde <span id="s">12:47</span> and more</p>')).marks
    expect(more).toEqual([])
    expect(m).toMatchObject({ rule: 'time', text: '12:47', y: expect.any(Number) })
    expect(m.x).toBeGreaterThan(40)
    expect(m.w).toBeLessThan(60)
    const pieces = await marks('<p id="p"></p><p>12<br>:47</p><div>12<div>:47</div></div><script>document.querySelector("#p").append("vor ", "5", " Minuten")</script><p><b>24</b>. Dezember</p>')
    expect(pieces.marks.map((x) => x.text)).toEqual(expect.arrayContaining(['vor 5 Minuten', '24. Dezember']))
    expect(new Set(pieces.marks.map((x) => x.text)).size).toBe(2)
    // On two lines it is two boxes, neither over the rest of the lines.
    const wrapped = (await marks('<p style="margin:0;width:200px">aaaaaaaaaaaa 24. Dezember 2026 bbbb</p>')).marks
    expect(wrapped.length).toBe(2)
    expect(wrapped[0].w).toBeLessThan(100)
  })

  test('only what can be seen', async () => {
    const hidden = ['display:none', 'visibility:hidden', 'opacity:0', 'position:absolute;width:1px;height:1px;overflow:hidden', 'position:absolute;left:-999px', 'position:absolute;top:900px']
    expect((await marks(hidden.map((s) => `<div style="${s}">12:47</div>`).join(''))).marks).toEqual([])
    const [cut] = (await marks('<div style="width:20px;overflow:hidden;white-space:nowrap">12:47:03</div>')).marks
    expect(cut).toMatchObject({ x: 0, w: 20 })
  })

  test('not over a dialog that lies on top, but through its veil', async () => {
    const page = (/** @type {string} */ at) => `<p style="margin:0">12:47</p><p style="margin:280px 0 0 390px">13:13</p>
      <dialog style="width:300px;height:200px;background:white">Ordinary</dialog><style>::backdrop{background:rgba(0,0,0,.4)}</style><script>document.querySelector('dialog').${at}()</script>`
    expect((await marks(page('showModal'))).marks.map((m) => m.text)).toEqual(['12:47'])
    const bar = (/** @type {string} */ bg) => `<p style="margin:0">12:47</p><div style="position:absolute;inset:0 0 auto 0;height:40px;background:${bg}"></div>`
    expect((await marks(bar('white'))).marks).toEqual([])
    expect((await marks(bar('rgba(255,255,255,.3)'))).marks).toHaveLength(1)
    expect((await marks(bar('transparent'))).marks).toHaveLength(1)
  })

  test('<time>, fields, QR codes', async () => {
    const got = await marks(`<div><time datetime="2026-12-24T18:00">heute Abend</time></div>
      <input value="24.12.2026" style="width:300px"><input type="date" value="2026-12-24"><input value="Ostern"><textarea>${'Worte '.repeat(9)} 12:47</textarea><input type="password" value="12:47">
      <div class="qr-box">${QR}</div><img alt="QR-Code zum Eintragen" width="90" height="90" src="data:,"><canvas id="gameQr" width="80" height="80"></canvas>
      <button aria-label="QR-Code zeigen"><svg width="20" height="20"></svg></button><div class="square">${QR}</div><div class="sqrt">${QR}</div>
      <section class="qr-section" style="width:700px"><p>Ein Text</p><svg width="50" height="50"></svg></section>`)
    const of = (/** @type {string} */ rule) => got.marks.filter((m) => m.rule === rule)
    expect(of('time').map((m) => m.text)).toEqual(['heute Abend'])
    expect(of('time')[0].w).toBeLessThan(150)
    expect(of('field').map((m) => m.text)).toEqual(['24.12.2026', '2026-12-24'])
    expect(of('field')[0].w).toBeGreaterThan(290)
    expect(new Set(of('qr').map((m) => m.w))).toEqual(new Set([120, 90, 80]))
  })

  test('a field by what it shows, not by a value nobody sees', async () => {
    const id = '1b4e28ba-2fa1-11d2-883f-0016d3cca427'
    const got = await marks(`${['checkbox', 'radio'].map((t) => `<input type="${t}" value="${id}" style="width:40px;height:40px">`).join('')}<input type="submit" value="Buchen bis 12:47">
      <select><option>Bitte wählen</option><option selected>24.12.2026, 12:47</option></select><select><option>Ostern</option><option>12:47</option></select><select size="3"><option selected>12:47</option></select>`)
    expect(got.marks.map((m) => [m.rule, m.text])).toEqual([['field', 'Buchen bis 12:47'], ['field', '24.12.2026, 12:47']])
  })

  test('text the mouse passes through, over a picture', async () => {
    const card = (/** @type {string} */ css, over = '') => `<div style="position:relative;height:200px"><canvas style="position:absolute;inset:0" width="300" height="200"></canvas><div style="position:absolute;top:20px;left:20px;${css}"><b style="color:red">24.12.2026</b></div>${over}</div>`
    expect((await marks(card(''))).marks).toHaveLength(1)
    expect((await marks(card('pointer-events:none'))).marks.map((m) => m.text)).toEqual(['24.12.2026'])
    // Something else lies over it all the same.
    expect((await marks(card('pointer-events:none', '<div style="position:absolute;inset:0;background:white"></div>'))).marks).toEqual([])
    const page = await browser.newPage()
    await page.setContent(card('pointer-events:none'))
    const before = await page.content()
    await page.evaluate(collectSpots, {})
    await page.evaluate(collectVaries, { rules: varyingRules({ now }), selectors: [] })
    expect(await page.content()).toBe(before)
    await page.close()
  })

  test('what is named, however thin, and by its content when it has no area', async () => {
    const got = await marks(`<div class="bar" style="width:200px;height:3px;background:red"></div>
      <div class="flat" style="position:relative;height:0"><i style="position:absolute;top:10px;left:10px;width:30px;height:20px"></i></div>
      <span class="none" style="display:contents">Ann</span><p class="gone" style="display:none">Bob</p>`, ['.bar', '.flat', '.none', '.gone'], [])
    expect(got.marks.map((m) => [m.rule, m.w, m.h])).toEqual([['.bar', 200, 3], ['.flat', 30, 20], ['.none', expect.any(Number), expect.any(Number)]])
    expect(got.found).toEqual(['.bar', '.flat', '.none'])
  })

  test('a very long table keeps its boxes, joined by column', () => {
    const size = { w: 1000, h: 60_000 }
    const row = (/** @type {number} */ i) => [{ x: 10, y: i * 24, w: 60 + (i % 3), h: 18 }, { x: 200, y: i * 24, w: 300, h: 18 }, { x: 700 - (i % 5), y: i * 24, w: 50 + (i % 5), h: 18 }]
    const few = Array.from({ length: 300 }, (_, i) => row(i)).flat()
    expect(boxes(few, size)).toHaveLength(900)
    // Row 1000 has none in its first column, and shows something else there.
    const many = Array.from({ length: 2000 }, (_, i) => row(i).slice(i === 1000 ? 1 : 0)).flat()
    const got = boxes(many, size)
    expect(got.length).toBeLessThan(MOST)
    expect(got).toEqual([{ x: 8, y: 0, w: 66, h: 23_996 }, { x: 198, y: 0, w: 304, h: 47_996 }, { x: 694, y: 0, w: 58, h: 47_996 }, { x: 8, y: 24_022, w: 66, h: 23_974 }])
  })

  test('what the config and the app name, and selectors that are none', async () => {
    const got = await marks('<p class="who" style="width:100px;margin:0">Ann</p><p data-atlas-varies style="width:50px">Bob</p>', ['.who', '.nobody', 'p[[', ''], [])
    expect(got.marks.map(({ rule, text, w }) => [rule, text, w])).toEqual([['[data-atlas-varies]', 'Bob', 50], ['.who', 'Ann', 100]])
    expect(got.bad).toEqual(['p[[', ''])
    expect(got.found).toEqual(['[data-atlas-varies]', '.who'])
  })

  test('whole pixels, padded, inside the picture, overlapping ones as one', () => {
    const size = { w: 100, h: 100 }
    expect(boxes([{ x: 10.4, y: 10.6, w: 20.3, h: 10 }], size)).toEqual([{ x: 8, y: 8, w: 25, h: 15 }])
    expect(boxes([{ x: 0, y: 95, w: 200, h: 20 }], size)).toEqual([{ x: 0, y: 93, w: 100, h: 7 }])
    expect(boxes([{ x: 0, y: 200, w: 10, h: 10 }], size)).toEqual([])
    expect(boxes([{ x: 10, y: 10, w: 20, h: 10 }, { x: 28, y: 10, w: 20, h: 10 }, { x: 12, y: 12, w: 4, h: 4 }], size)).toEqual([{ x: 8, y: 8, w: 42, h: 14 }])
    // Joined, these two would cover what is beside them.
    expect(boxes([{ x: 10, y: 10, w: 50, h: 5 }, { x: 10, y: 10, w: 5, h: 50 }], size)).toHaveLength(2)
  })
})

describe('comparing with boxes', () => {
  /** A white picture with black rectangles, in CSS pixels. */
  const compared = async (/** @type {{ w?: number, h?: number, scale?: number, dark: number[][], varies?: any }[]} */ pictures, where = false) => {
    const page = await browser.newPage()
    try {
      const sources = await page.evaluate((all) => Promise.all(all.map(async ({ w = 200, h = 100, scale = 2, dark, varies }) => {
        const c = new OffscreenCanvas(w * scale, h * scale)
        const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
        g.scale(scale, scale)
        g.fillStyle = 'white'
        g.fillRect(0, 0, w, h)
        g.fillStyle = 'black'
        for (const [x, y, dw, dh] of dark) g.fillRect(x, y, dw, dh)
        return { url: URL.createObjectURL(await c.convertToBlob()), width: w, varies }
      })), pictures)
      return /** @type {any} */ (await page.evaluate(`(${differ})(${JSON.stringify(sources)}, ${where})`))
    } finally {
      await page.close()
    }
  }
  const box = (/** @type {number[]} */ [x, y, w, h]) => ({ x, y, w, h })

  test('what differs only under a box is the same, in whichever capture the box is', async () => {
    const [a, b] = [{ dark: [[20, 20, 10, 10]] }, { dark: [[24, 20, 10, 10]] }]
    const plain = await compared([a, b])
    expect(plain.share).toBeGreaterThan(NOISE)
    expect(plain.ignored).toBe(0)
    const varies = [box([20, 20, 14, 10])]
    for (const pair of [[{ ...a, varies }, b], [a, { ...b, varies }], [{ ...a, varies }, { ...b, varies }]]) expect(await compared(pair)).toEqual({ share: 0, ignored: 1 })
    // One box that differs, one that does not.
    expect(await compared([{ ...a, varies: [...varies, box([100, 50, 20, 20])] }, b])).toEqual({ share: 0, ignored: 1 })
  })

  test('a change beside the box still counts, as a share of the whole picture', async () => {
    const got = await compared([{ dark: [], varies: [box([0, 0, 100, 100])] }, { dark: [[0, 0, 10, 10], [100, 0, 20, 10]] }])
    expect(got).toEqual({ share: 1, ignored: 1 })
  })

  test('a box covers every pixel it touches, at any pixel ratio', async () => {
    for (const scale of [1, 1.5, 2, 3]) {
      const r = [21, 21, 13, 9]
      expect(await compared([{ scale, dark: [] }, { scale, dark: [r], varies: [{ x: 19, y: 19, w: 17, h: 13 }] }]), String(scale)).toEqual({ share: 0, ignored: 1 })
    }
    expect((await compared([{ scale: 1, dark: [[20, 20, 10, 10]] }, { scale: 2, dark: [[20, 20, 10, 10]] }])).share).toBe(0)
  })

  test('pictures of another height, and one that is none', async () => {
    expect((await compared([{ dark: [] }, { h: 200, dark: [] }])).share).toBe(50)
    const page = await browser.newPage()
    expect(await page.evaluate(differ, [{ url: 'data:,no', width: 1 }, { url: 'data:,no', width: 1 }])).toEqual({ broken: 'data:,no' })
    await page.close()
  })

  test('where they differ', async () => {
    const { places } = await compared([{ dark: [] }, { dark: [[20, 20, 10, 10], [32, 20, 4, 10], [150, 60, 20, 20]], varies: [box([140, 50, 40, 40])] }], true)
    expect(places).toEqual([box([20, 20, 16, 10])])
  })
})

describe('the words beside a value', () => {
  /** Two pages as the capture takes them, compared. */
  const both = async (/** @type {string[]} */ ...pages) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 200 }, deviceScaleFactor: 2 })
    try {
      const shots = []
      for (const html of pages) {
        await page.setContent(`<style>body{margin:0;font:16px/24px sans-serif}div{padding:8px}</style>${html}`)
        const png = (await page.screenshot()).toString('base64')
        await page.evaluate(collectSpots, { fold: true, height: 200 })
        const got = await page.evaluate(collectVaries, { rules: varyingRules({ locale: 'de-DE', base, now }), selectors: [], fold: true })
        const size = { w: 900, h: 200 }
        shots.push({ shot: `data:image/png;base64,${png}`, thumb: '', size, varies: boxes(got.marks, size), lines: whole(got.lines, size) })
      }
      const [a, b] = shots
      const found = /** @type {any} */ (await page.evaluate(differ, sourcesOf(a, b, [a.shot, b.shot])))
      const bare = /** @type {any} */ (await page.evaluate(differ, [a, b].map((s) => ({ url: s.shot, width: 900, varies: s.varies }))))
      return { share: found.share, bare: bare.share, lines: shots.map((s) => s.lines.map((l) => l.text)) }
    } finally {
      await page.close()
    }
  }
  const strip = (/** @type {string} */ time, o = {}) => {
    const { css = '', behind = 'Was du hier eingibst, wird mit ihr gelöscht.', more = '' } = /** @type {Record<string, string>} */ (o)
    return `<div style="${css}"><b>Deine Kopie läuft am 24.12.2026, ${time} ab.</b> <span>${behind}</span></div>${more}`
  }

  test('they move with it, to the right, to both sides or to the left, and that is no change', async () => {
    for (const align of ['left', 'center', 'right']) {
      const got = await both(strip('11:11', { css: `text-align:${align}` }), strip('20:48', { css: `text-align:${align}` }))
      expect(got.lines[0], align).toEqual(['Deine Kopie läuft am… ab. Was du hier eingibst, wird mit ihr gelöscht.'])
      expect(got.bare, align).toBeGreaterThan(NOISE)
      expect(got.share, align).toBe(0)
    }
  })

  test('another word, colour or place is one', async () => {
    const was = strip('11:11')
    for (const now of [strip('20:48', { behind: 'Was du hier eingibst, wird mit ihr behalten.' }), strip('20:48', { css: 'color:#c00' }), strip('20:48', { css: 'padding-left:60px' }), strip('20:48', { css: 'font-size:18px' })])
      expect((await both(was, now)).share, now).toBeGreaterThan(NOISE)
  })

  test('a change in another line still counts, and the same line twice is told apart by its place', async () => {
    expect((await both(strip('11:11', { more: '<div>one</div>' }), strip('20:48', { more: '<div>two and more</div>' }))).share).toBeGreaterThan(NOISE)
    expect((await both(strip('11:11') + strip('11:17'), strip('20:48') + strip('20:40'))).share).toBe(0)
    expect((await both(strip('11:11'), strip('20:48') + strip('20:40'))).share).toBeGreaterThan(NOISE)
  })

  test('only the line it stands in, and none that something lies over', async () => {
    const narrow = await both(strip('11:11', { css: 'width:360px' }), strip('20:48', { css: 'width:360px' }))
    expect(narrow.lines[0]).toHaveLength(1)
    expect(narrow.lines[0][0]).not.toContain('gelöscht')
    const over = '<p style="position:fixed;top:0;left:420px;width:200px;height:60px;margin:0;background:#fff">Gespeichert</p>'
    expect((await both(strip('11:11') + over, strip('20:48') + over)).lines).toEqual([[], []])
  })

  test('a value alone on its line needs none', async () => {
    expect((await both('<div>11:11</div>', '<div>20:48</div>')).lines).toEqual([[], []])
  })
})

describe('naming what differs', () => {
  const named = async (/** @type {string} */ body) => {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    try {
      await page.setContent(`<style>body{margin:0;font:16px/20px monospace}p{margin:0}</style>${body}`)
      const places = await page.evaluate(() => [...document.querySelectorAll('[data-here]')].map((el) => {
        const { x, y, width: w, height: h } = el.getBoundingClientRect()
        el.removeAttribute('data-here')
        return { x: x + 1, y: y + 1, w: w - 2, h: h - 2 }
      }))
      return (await page.evaluate(nameThem, { places })).map((n) => n?.selector)
    } finally {
      await page.close()
    }
  }

  test('by a name that is there tomorrow, not by one a build or a state made', async () => {
    expect(await named('<p data-here class="css-1x2y3z text-sm is-open game-code">A</p>')).toEqual(['.game-code'])
    expect(await named('<p data-here data-testid="code" class="x">A</p><p class="x">B</p>')).toEqual(['[data-testid="code"]'])
    expect(await named('<div class="card"><p data-here id="row-83721" class="mt-2">A</p></div><p>B</p><p>C</p>')).toEqual(['.card p'])
    expect(await named('<input data-here name="email">')).toEqual(['input[name=email]'])
    expect(await named('<table class="log"><tr><td>1</td><td data-here>2</td></tr><tr><td>1</td><td>2</td></tr></table>')).toEqual(['.log td:nth-child(2)'])
  })

  test('two texts, cut to where they part', () => {
    expect(excerpt('Guest 1', 'Guest 2')).toEqual({ was: 'Guest 1', now: 'Guest 2' })
    const { was, now } = excerpt(`${'word '.repeat(30)}one ${'more '.repeat(30)}`, `${'word '.repeat(30)}two ${'more '.repeat(30)}`)
    expect(was).toMatch(/^….*word one more.*…$/)
    expect(now).toContain('two')
    expect(excerpt('same', 'same').now).toBe('same')
  })
})
