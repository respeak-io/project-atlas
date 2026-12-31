/**
 * What differs in every capture although nobody changed anything: the time, dates, random ids, QR
 * codes. Their boxes are left out when two captures are compared. A box over ordinary content would
 * hide a real change, so a rule that is not sure says no.
 *
 * It is enough when ONE of two captures has the box. That is why the rules may miss a value now and
 * then: a clock at 12:45, an id that happens to have no digit.
 *
 * @typedef {{ name: string, source: string, flags: string }} Rule
 * @typedef {import('../format.mjs').Rect} Rect
 */

/** These are written without a space between words: 12:47に更新. */
const DENSE = '[\\p{sc=Han}\\p{sc=Hira}\\p{sc=Kana}\\p{sc=Hang}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmr}\\p{sc=Mymr}ー]'
/** A letter or digit that would make what is beside it a part of a longer word. */
const JOINED = `(?:(?!${DENSE})[\\p{L}\\p{N}])`
const START = `(?<!${JOINED})`
const END = `(?!${JOINED})`
const DAY = '(?:0?[1-9]|[12]\\d|3[01])'
const MONTH = '(?:0?[1-9]|1[0-2])'
const TWO = { day: '(?:0[1-9]|[12]\\d|3[01])', month: '(?:0[1-9]|1[0-2])' }
const HOUR = '(?:[01]\\d|2[0-3])'
const MINUTE = '[0-5]\\d'
const HALF = '\\s?(?:[AaPp]\\.?[Mm]\\b\\.?)'

const plain = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+')
const compiles = (/** @type {string} */ source) => {
  try {
    return !!new RegExp(source, 'u')
  } catch {
    return false
  }
}
/** The first that fits is taken, so what says more comes first. What some language's words make unreadable costs itself, not the capture. */
export const oneOf = (/** @type {Iterable<string>} */ list) => `(?:${[...new Set(list)].filter(compiles).join('|') || '(?!)'})`
const longest = (/** @type {string[]} */ list) => [...list].sort((a, b) => b.length - a.length)

/**
 * The ways a language writes a date, read off the browser's own: `24. Dezember 2026`, `Dec 24`.
 * @param {string} locale @param {string} year
 */
function dateForms(locale, year) {
  /** @type {Intl.DateTimeFormatOptions[]} */
  const styles = [
    { dateStyle: 'long' }, { dateStyle: 'medium' }, { day: 'numeric', month: 'short', year: 'numeric' }, { dateStyle: 'short' },
    { day: 'numeric', month: 'long' }, { day: 'numeric', month: 'short' }, { day: '2-digit', month: '2-digit' },
  ]
  return styles.flatMap((style) => {
    const format = new Intl.DateTimeFormat(locale, { ...style, timeZone: 'UTC', numberingSystem: 'latn' })
    const parts = format.formatToParts(new Date('2026-03-05T12:00Z'))
    const numeric = parts.every((p) => p.type === 'literal' || /^\d+$/.test(p.value))
    // 12/24 is a score or a fraction as well.
    if (numeric && !parts.some((p) => p.type === 'year') && !/^\d+\.\s?\d+\.$/.test(format.format(new Date('2026-03-05T12:00Z')))) return []
    return [parts.map((p) => {
      if (p.type === 'literal') return plain(p.value)
      if (p.type === 'year') return p.value.length === 2 ? `(?:${year}|${year.replace(/\b20/g, '')})` : year
      if (p.type === 'day') return p.value === '05' ? TWO.day : `${DAY}(?:st|nd|rd|th)?`
      if (p.type !== 'month') return plain(p.value)
      if (/^\d+$/.test(p.value)) return p.value === '03' ? TWO.month : MONTH
      const names = Array.from({ length: 12 }, (_, m) => format.formatToParts(new Date(Date.UTC(2026, m, 5))).find((x) => x.type === 'month')?.value ?? '')
      return oneOf(longest(names).flatMap((n) => [n, n.toUpperCase()]).map((n) => plain(n).replace(/\\\.$/, '\\.?')))
    }).join('')]
  })
}

/** "5 minutes ago" as the browser writes it in a language. @param {string} locale */
const agoForms = (locale) => /** @type {const} */ (['long', 'short']).flatMap((style) => {
  const format = new Intl.RelativeTimeFormat(locale, { style, numeric: 'always' })
  return /** @type {const} */ (['second', 'minute', 'hour', 'day', 'week', 'month', 'year']).flatMap((unit) =>
    // `5 分前` is written without the space.
    [-1, -2, -5].map((n) => plain(format.format(n, unit)).replace(/\d+/, '\\d+').replace('\\d+\\s+', '\\d+\\s*').replaceAll('\\.', '\\.?')))
})

/**
 * How a language writes the time: `dot` for 12.47, `lone` when an hour below ten has one digit, and
 * its words for the half of the day, before or behind the time: 午後9:05.
 * @param {string} locale
 */
function clockForm(locale) {
  const format = new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: 'UTC', numberingSystem: 'latn' })
  const day = Array.from({ length: 24 }, (_, h) => format.formatToParts(new Date(Date.UTC(2026, 2, 5, h, 5))))
  const nine = day[9]
  const at = (/** @type {string} */ type) => nine.findIndex((p) => p.type === type)
  const half = oneOf(day.map((parts) => plain(parts.find((p) => p.type === 'dayPeriod')?.value ?? '')).filter(Boolean))
  const before = at('dayPeriod') < at('hour')
  return {
    dot: nine[at('hour') + 1]?.value === '.',
    lone: at('dayPeriod') < 0 && nine[at('hour')].value === '9',
    before: before ? `${half}\\s?` : '(?!)', after: before ? '(?!)' : `\\s?${half}`,
  }
}

const LETTER = '[A-Za-z]'
/** A run of letters somebody may have written: covid, Pro, RTX, iPhone. Not aBqX. */
const WORDS = '(?:[a-z]*(?:[A-Z][a-z]+)+[A-Z]?|[a-z]+|[A-Z]+)'
/** Such words with numbers between them: base64EncodeUtf8String. */
const NAMED = `\\d*(?:${WORDS}\\d+)*${WORDS}?`
const IDS = [
  '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',
  // Long, with digits and both cases, as nanoid makes them. Not Cornershop-Turnier-2026-Finale.
  `(?<![\\w-])(?=[\\w-]*\\d)(?=[\\w-]*[A-Z])(?=[\\w-]*[a-z])(?!(?=[\\w-]*[a-z]{3})${NAMED}(?:[_-]${NAMED})*(?![\\w-]))[\\w-]{16,}(?![\\w-])`,
  [
    // Letters and digits in turn, but not 1920x1080px, 2h30m15s or 1080p60fps,
    `(?!\\d+(?:x\\d+)+[a-z]{0,3}${END})(?!(?:\\d+(?:h|min|m|s|d|p|fps))+${END})`,
    // not one number between two words: covid19test,
    `(?!(?=${LETTER}{3,}\\d+${LETTER}{3}|${LETTER}+\\d+${LETTER}{5}|${LETTER}{5,}\\d)(?:[A-Z]?[a-z]+|[A-Z]+)\\d+(?:[A-Z]?[a-z]+|[A-Z]+)${END})`,
    // and no names of things: H1N1Virus, RTX4070Ti.
    `(?!(?=\\w*[A-Z])(?=\\w*${LETTER}[a-z]{3})${NAMED}${END})(?!(?=\\w*[A-Z])(?=\\w{8,10}${END})\\w*\\d{4})`,
    `(?=${LETTER}+\\d+${LETTER}|\\d+${LETTER}+\\d)[A-Za-z0-9]{8,}`,
  ].join(''),
  `(?=\\d*[a-f])(?=[a-f]*\\d)[0-9a-f]{12,}`,
]

/**
 * @param {{ locale?: string, base?: string, now?: Date }} [o] `base`: the address of the app under test
 * @returns {Rule[]}
 */
export function varyingRules({ locale = 'en-US', base, now = new Date() } = {}) {
  const y = now.getFullYear()
  // A date far from today was written by somebody, one close to it may be counted from today.
  const year = `(?:${y - 1}|${y}|${y + 1})`
  const locales = [...new Set([locale, 'en-US', 'en-GB'])]

  const { dot, lone, before, after } = clockForm(locale)
  const short = lone ? '\\d' : '(?!)'
  const sep = dot ? '[:.]' : ':'
  const anyTime = `(?:(?:${before})?(?:${HOUR}|\\d)${sep}${MINUTE}(?:${sep}${MINUTE})?(?:${HALF}|${after}|\\s?Uhr\\b)?|\\d{1,2}\\.${MINUTE}\\s?Uhr\\b)`
  // A full quarter of an hour is an appointment or an opening hour far more often than the time now.
  const odd = '(?!00|15|30|45)[0-5]\\d'
  const twelve = `(?:1[0-2]|0?[1-9])${sep}${odd}`
  const time = [
    `(?:${HOUR}|\\d):${MINUTE}:${MINUTE}(?:\\.\\d+)?(?:${HALF})?`,
    `${twelve}(?:${HALF}|${after})`, `${before}${twelve}`,
    `(?:${HOUR}|\\d)[:.]${odd}\\s?Uhr\\b`,
    `(?!16:10|21:10)(?:${HOUR}|${short}):${odd}`,
    // Where the time has a dot, a price has a comma, but not in every shop.
    ...(dot ? [`(?:${HOUR}\\.${MINUTE}\\.${MINUTE}|(?:${HOUR}|${short})\\.${odd})(?!\\s?(?:[%\\p{Sc}]|kr\\b))`] : []),
  ]

  const weekdays = locales.flatMap((l) => /** @type {const} */ (['long', 'short']).flatMap((weekday) =>
    Array.from({ length: 7 }, (_, d) => plain(new Intl.DateTimeFormat(l, { weekday, timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 2, 1 + d)))).replace(/\\\.$/, ''))))
  const dates = [
    `${year}-${TWO.month}-${TWO.day}(?:T[\\d:.]+(?:Z|[+-]\\d\\d:?\\d\\d)?)?`,
    ...['\\.\\s?', '\\/', '-'].flatMap((s) => [`${DAY}${s}${MONTH}${s}${year}`, `${MONTH}${s}${DAY}${s}${year}`]),
    // With a year first: 24. Dezember alone would leave the 2026 behind it.
    ...locales.flatMap((l) => dateForms(l, year)).sort((a, b) => Number(b.includes(year)) - Number(a.includes(year))),
  ]
  const units = '(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?|mos?|months?|y|yrs?|years?)'
  const dauer = '(?:Sek(?:unden?)?|Min(?:uten?)?|Std|Stunden?|Tag(?:e|en)?|Wochen?|Monat(?:e|en)?|Jahr(?:e|en)?)'
  const ago = [
    ...[...new Set([locale, 'en', 'de'])].flatMap(agoForms),
    `(?:\\d+|an?|(?:a )?few)\\s?${units}\\.?\\s+ago`, 'just now', '(?:a moment|moments) ago',
    `vor\\s+(?:(?:etwa|ca\\.|rund|fast|über|mehr als|weniger als)\\s+)?(?:\\d+|eine[mr]?|einigen|wenigen|ein paar)\\s+${dauer}\\.?`,
    'gerade eben', 'eben gerade', 'soeben', 'vor Kurzem',
  ]

  const own = ['(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):\\d+']
  if (base && new URL(base).port) own.push(plain(new URL(base).host))
  return [
    { name: 'address', source: `${START}(?:https?:\\/\\/)?${oneOf(own)}(?:[/?#][^\\s"'<>]*)?`, flags: 'gu' },
    // Not the start of a longer number, not the 24. Dezember of a year long gone.
    { name: 'date', source: `(?<!${JOINED}|\\d[.,/-])(?:${oneOf(longest(weekdays))}\\.?,?\\s+)?${oneOf(dates)}(?!${JOINED}|[./-]\\d|\\.?,?\\s+(?:19|20)\\d\\d${END})(?:,?\\s+(?:(?:um|at|·|-|–)\\s+)?${anyTime})?`, flags: 'gu' },
    { name: 'time', source: `(?<!${JOINED}|\\+|[:.,/]\\d?)${oneOf(time)}(?!${JOINED}|[:.,/]\\d)`, flags: 'gu' },
    { name: 'ago', source: `${START}${oneOf(longest(ago))}${END}`, flags: 'giu' },
    { name: 'id', source: `${START}${oneOf(IDS)}${END}`, flags: 'gu' },
  ]
}

/**
 * Runs INSIDE the page, right after `collectSpots` (it uses that one's `__atlasCut`). Self-contained,
 * Playwright sends its source. `marks`: the visible part of everything that varies, in the picture's
 * coordinates, with the rule that found it. `bad`: selectors the browser does not understand.
 * `found`: those that cover something here. `lines`: the lines of text with something of the rules in them.
 *
 * @param {{ rules: Rule[], selectors: string[], fold?: boolean }} o
 */
export function collectVaries({ rules, selectors, fold = false }) {
  /** @type {({ rule: string, text: string } & Rect)[]} */
  const marks = []
  const [dx, dy] = fold ? [0, 0] : [scrollX, scrollY]
  /** @typedef {{ l: number, t: number, r: number, b: number }} Sides */
  const cut = /** @type {(el: Element, inner?: DOMRect, least?: number) => Sides | null} */ (/** @type {any} */ (window).__atlasCut)
  /** With `display: contents` it has no box, but what is in it has. */
  const shown = /** @type {(el: Element) => boolean} */ ((el) =>
    getComputedStyle(el).display === 'contents' && el.parentElement ? shown(el.parentElement) : el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }))

  /** Does it hide what is behind it? */
  const solid = (/** @type {Element} */ el, /** @type {number} */ x, /** @type {number} */ y) => {
    const r = el.getBoundingClientRect()
    // A dialog also answers for the veil around it.
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false
    const c = getComputedStyle(el)
    if (Number(c.opacity) < 0.9) return false
    if (/^(IMG|VIDEO|CANVAS|IFRAME)$/.test(el.tagName) || c.backgroundImage !== 'none') return true
    const alpha = /^rgba\(.*,\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/.exec(c.backgroundColor)
    return !alpha || Number(alpha[1] ?? alpha[2]) >= 0.9
  }
  const lowered = /** @type {[Element, unknown][]} */ (/** @type {any} */ (window).__atlasBars ?? [])
  /**
   * Something lies over it, so the box would cover that. Outside the window nothing can be asked, and
   * only the bars moved to the page's end (settle.mjs) are known to lie there.
   */
  const covered = (/** @type {Element} */ el, /** @type {Sides} */ v) => {
    const points = [0.1, 0.5, 0.9].map((f) => [v.l + (v.r - v.l) * f, (v.t + v.b) / 2])
    if (lowered.some(([bar]) => !bar.contains(el) && points.every(([x, y]) => solid(bar, x, y)))) return true
    const asked = points.filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)
    // What the mouse passes through is left out of the answer, as if it were not there.
    const through = getComputedStyle(el).pointerEvents === 'none' && 'style' in el
    const style = el.getAttribute('style')
    if (through) /** @type {HTMLElement} */ (el).style.setProperty('pointer-events', 'auto', 'important')
    const hidden = asked.length > 0 && asked.every(([x, y]) => {
      for (const top of document.elementsFromPoint(x, y)) {
        if (el.contains(top)) return false
        if (!top.contains(el) && solid(top, x, y)) return true
      }
      return false
    })
    if (through) style === null ? el.removeAttribute('style') : el.setAttribute('style', style)
    return hidden
  }
  /** @type {({ text: string, look: string } & Rect)[]} */
  const lines = []
  /**
   * The words beside a value that varies move with its width. What is said of them, and how they look, tells a
   * comparison whether they did anything else. `left`: the text of `nodes` with a NUL for each letter that varies.
   */
  const line = (/** @type {DOMRect} */ value, /** @type {string} */ left) => {
    const looks = new Set()
    const box = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }
    let says = ''
    for (const m of left.matchAll(/[^\s\0]+|\0+/g)) {
      for (const { node, from } of nodes) {
        const [start, end] = [Math.max(m.index, from), Math.min(m.index + m[0].length, from + node.data.length)]
        if (start >= end) continue
        const range = document.createRange()
        range.setStart(node, start - from)
        range.setEnd(node, end - from)
        const el = /** @type {Element} */ (node.parentElement)
        for (const r of range.getClientRects()) {
          const middle = (r.top + r.bottom) / 2
          if (!r.width || middle < value.top || middle > value.bottom) continue
          const v = cut(el, r, 1)
          // Half of it is cut off, or something lies over it: that would be left out too.
          if (!v || v.r - v.l < r.width - 1 || !shown(el) || covered(el, v)) return
          Object.assign(box, { l: Math.min(box.l, v.l), t: Math.min(box.t, v.t), r: Math.max(box.r, v.r), b: Math.max(box.b, v.b) })
          says += m[0][0] === '\0' ? (says.endsWith('…') ? '' : '…') : `${says && /\s/.test(left[m.index - 1] ?? '') && start === m.index ? ' ' : ''}${left.slice(start, end)}`
          const c = getComputedStyle(el)
          looks.add([c.color, c.backgroundColor, c.fontStyle, c.fontWeight, c.fontSize, c.fontFamily, c.textDecorationLine].join(' '))
        }
      }
    }
    // Alone on its line, its own box is enough.
    if (says.replace('…', '')) lines.push({ text: says, look: [...looks].join(', '), x: box.l + dx, y: box.t + dy, w: box.r - box.l, h: box.b - box.t })
  }
  /** `least`: how high and wide what can be seen of it has to be. */
  const mark = (/** @type {string} */ rule, /** @type {string} */ text, /** @type {Element} */ el, /** @type {Iterable<DOMRect>} */ rects, least = 4) => {
    if (!shown(el)) return
    const whole = el.getBoundingClientRect()
    for (const r of rects) {
      const own = r.width === whole.width && r.height === whole.height
      const v = r.width && r.height ? cut(el, own ? undefined : r, least) : null
      if (v && !covered(el, v)) marks.push({ rule, text: text.trim().replace(/\s+/g, ' ').slice(0, 80), x: v.l + dx, y: v.t + dy, w: v.r - v.l, h: v.b - v.t })
    }
  }
  const inside = (/** @type {Element} */ el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const rects = [...range.getClientRects()]
    return rects.length ? rects : el.getClientRects()
  }

  // Frameworks write `{{ n }} min ago` as several text nodes, so all inline text of a block is read as one.
  /** @type {{ node: Text, from: number }[]} */
  let nodes = []
  let text = ''
  const read = () => {
    // One that was found already is not looked at again: 127.0.0.1:47600/g/x1y2z3a4 is one address.
    let left = text
    /** @type {DOMRect[]} */
    const values = []
    for (const { name, source, flags } of text.trim() ? rules : []) {
      for (const m of left.matchAll(new RegExp(source, flags))) {
        const at = (/** @type {number} */ i, /** @type {boolean} */ end) => {
          const n = /** @type {{ node: Text, from: number }} */ (nodes.findLast((x) => (end ? x.from < i : x.from <= i)))
          return /** @type {const} */ ([n.node, i - n.from])
        }
        const range = document.createRange()
        range.setStart(...at(m.index, false))
        range.setEnd(...at(m.index + m[0].length, true))
        const had = marks.length
        mark(name, m[0], /** @type {Element} */ (range.startContainer.parentElement), range.getClientRects())
        if (marks.length > had) values.push(...range.getClientRects())
        left = left.slice(0, m.index) + '\u0000'.repeat(m[0].length) + left.slice(m.index + m[0].length)
      }
    }
    /** @type {DOMRect[]} */
    const seen = []
    for (const r of values) {
      const middle = (r.top + r.bottom) / 2
      if (seen.some((o) => middle >= o.top && middle <= o.bottom)) continue
      seen.push(r)
      line(r, left)
    }
    ;[nodes, text] = [[], '']
  }
  /** @type {Map<Element, Element>} */
  const blocks = new Map()
  const block = /** @type {(el: Element) => Element} */ ((el) => {
    let b = blocks.get(el)
    if (!b) blocks.set(el, (b = el.parentElement && /^(inline|contents)$/.test(getComputedStyle(el).display) ? block(el.parentElement) : el))
    return b
  })
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  /** @type {Element | null} */
  let last = null
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n instanceof Element) {
      if (/^(BR|IMG|SVG|INPUT|CANVAS)$/i.test(n.tagName) || block(n) === n) read()
      continue
    }
    const el = n.parentElement
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|OPTION)$/.test(el.tagName)) continue
    const b = block(el)
    if (b !== last) read()
    last = b
    nodes.push({ node: /** @type {Text} */ (n), from: text.length })
    text += n.nodeValue
  }
  read()

  if (rules.length) {
    for (const el of document.querySelectorAll('time,relative-time')) mark('time', el.textContent ?? '', el, inside(el))

    // The value of all others is not what they show: a tick, a colour, a file.
    const fields = ['text', 'search', 'url', 'tel', 'email', 'number', 'date', 'time', 'datetime-local', 'month', 'week', 'button', 'submit', 'reset']
    for (const el of /** @type {NodeListOf<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>} */ (document.querySelectorAll('input,textarea,select'))) {
      if (el instanceof HTMLInputElement && !fields.includes(el.type)) continue
      // A list of several lines shows more than what is chosen.
      const says = !(el instanceof HTMLSelectElement) ? el.value : el.multiple || el.size > 1 ? '' : (el.selectedOptions[0]?.label ?? '')
      let rest = says
      for (const { source, flags } of rules) rest = rest.replace(new RegExp(source, flags), '')
      // Where the words stand in a field cannot be asked, so it gets a box as a whole. In a large one
      // that has to be most of what it holds.
      if (rest.length < says.length / (el.tagName === 'TEXTAREA' ? 2 : 1)) mark('field', says, el, [el.getBoundingClientRect()])
    }

    const says = (/** @type {Element} */ el) => [...el.attributes].some(({ name, value }) =>
      (/^(id|class|src|href|title|alt|aria-label|data-)/.test(name) && !/^data:/.test(value) && value.length < 200 &&
        /(^|[^a-z])qr([^a-z]|$)|qr[-_ ]?code/i.test(value)) || /[a-z]Qr(?![a-z])/.test(value) || /^data-(.*-)?qr(-|$)/.test(name)) ||
      /\bqr\b/i.test(el.querySelector(':scope > title')?.textContent ?? '')
    for (const el of document.querySelectorAll('svg,img,canvas,[class*=qr i],[id*=qr i]')) {
      const r = el.getBoundingClientRect()
      // A sign on a button is smaller.
      if (r.width < 40 || r.height < 40 || Math.max(r.width / r.height, r.height / r.width) > 1.25) continue
      if (el instanceof HTMLElement && el.innerText.trim()) continue
      // The code itself comes by its own turn, without the space around it.
      if ([...el.querySelectorAll('svg,img,canvas')].some((g) => g.getBoundingClientRect().width * 1.6 >= r.width)) continue
      for (let a = /** @type {Element | null} */ (el), up = 0; a && up < 4; a = a.parentElement, up++) {
        const p = a.getBoundingClientRect()
        const near = p.width <= r.width * 1.6 && p.height <= r.height * 1.6
        if (!near && (!(a instanceof HTMLElement) || a.innerText.trim() || a.querySelectorAll('svg,img,canvas').length > 1)) break
        if (!says(a)) continue
        mark('qr', '', el, [r])
        break
      }
    }
  }

  /** The whole element, or what is in it when it has no area of its own. @type {(s: string, el: Element) => void} */
  const declared = (s, el) => {
    const own = [...el.getClientRects()].filter((r) => r.width && r.height)
    if (own.length) return mark(s, el.textContent ?? '', el, own, 1)
    for (const n of el.childNodes) {
      if (n instanceof Element) declared(s, n)
      if (!(n instanceof Text)) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      mark(s, n.data, el, range.getClientRects(), 1)
    }
  }
  /** @type {string[]} */
  const bad = []
  /** @type {string[]} */
  const found = []
  for (const s of ['[data-atlas-varies]', ...selectors]) {
    try {
      const before = marks.length
      for (const el of document.querySelectorAll(s)) declared(s, el)
      if (marks.length > before) found.push(s)
    } catch {
      bad.push(s)
    }
  }
  return { marks, lines, bad, found }
}

const PAD = 2
/** More boxes than this on one screen are not kept. */
export const MOST = 2000

/** @param {Rect} a @param {Rect} b @returns {Rect} */
const around = (a, b) => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/** Whole pixels, a little larger, inside the picture, overlapping ones as one. @param {Rect[]} rects @param {{ w: number, h: number }} size @returns {Rect[]} */
export function boxes(rects, size) {
  /** @type {Rect[]} */
  const out = []
  const area = (/** @type {Rect} */ r) => r.w * r.h
  for (const r of rects) {
    const [x, y] = [Math.max(0, Math.floor(r.x - PAD)), Math.max(0, Math.floor(r.y - PAD))]
    let box = { x, y, w: Math.min(size.w, Math.ceil(r.x + r.w + PAD)) - x, h: Math.min(size.h, Math.ceil(r.y + r.h + PAD)) - y }
    if (box.w <= 0 || box.h <= 0) continue
    for (let i = 0; i < out.length; i++) {
      const o = out[i]
      if (o.x >= box.x + box.w || box.x >= o.x + o.w || o.y >= box.y + box.h || box.y >= o.y + o.h) continue
      const both = around(o, box)
      // Two that only touch at a corner would take in what is beside them.
      if (area(both) > (area(o) + area(box)) * 1.1) continue
      out.splice(i, 1)
      box = both
      i = -1
    }
    out.push(box)
  }
  out.sort((a, b) => a.y - b.y || a.x - b.x)
  return out.length > MOST ? columns(out) : out
}

/** The lines in whole pixels, as `boxes`. @param {import('../format.mjs').Line[]} lines @param {{ w: number, h: number }} size @returns {import('../format.mjs').Line[]} */
export const whole = (lines, size) => lines.flatMap(({ text, look, ...r }) => boxes([r], size).map((box) => ({ ...box, text, look }))).slice(0, MOST)

/** A long table: the boxes of one column as one, as long as no row between them goes without. @param {Rect[]} sorted */
function columns(sorted) {
  /** @type {{ box: Rect, last: Rect }[]} */
  const out = []
  for (const r of sorted) {
    const same = out.findLast(({ last: o }) => (Math.abs(o.x - r.x) <= 2 || Math.abs(o.x + o.w - r.x - r.w) <= 2) && r.y >= o.y && r.y - o.y - o.h <= Math.min(o.h, r.h))
    if (same) Object.assign(same, { box: around(same.box, r), last: r })
    else out.push({ box: r, last: r })
  }
  return out.map((o) => o.box)
}
