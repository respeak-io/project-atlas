/** The regions a page has in common with others: header, footer, menu, side bar. See docs/format.md. */

/**
 * @typedef {import('../format.mjs').Rect} Rect
 * @typedef {import('../format.mjs').Part} Part
 */

/**
 * Runs INSIDE the page, right after `collectSpots` (it uses that one's `__atlasCut`), while the bars are where
 * the picture has them. Self-contained, Playwright sends its source. The outermost regions that belong to the
 * page, in the picture's coordinates. `bad`: selectors the browser does not understand. `found`: the names of
 * those that are something here.
 *
 * @param {{ named: Record<string, string>, size: { w: number, h: number }, fold?: boolean }} o
 *   `named`: what the config adds, a selector for each name
 * @returns {{ parts: Part[], bad: string[], found: string[] }}
 */
export function collectParts({ named, size, fold = false }) {
  const [dx, dy] = fold ? [0, 0] : [scrollX, scrollY]
  const cut = /** @type {(el: Element) => { l: number, t: number, r: number, b: number } | null} */ (/** @type {any} */ (window).__atlasCut)
  const shown = (/** @type {Element} */ el) => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })
  const box = (/** @type {Element} */ el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + dx, y: r.y + dy, w: r.width, h: r.height }
  }
  const whole = (/** @type {Rect} */ r) => r.w >= size.w * 0.9 && r.h >= size.h * 0.8

  /** Something without holes lies over all of it: a dialog as large as a phone. Outside the window nothing can be asked. */
  const covered = (/** @type {Element} */ el, /** @type {Rect} */ r) => {
    const solid = (/** @type {Element} */ top, /** @type {number} */ x, /** @type {number} */ y) => {
      const o = top.getBoundingClientRect()
      // A dialog also answers for the veil around it.
      if (x < o.left || x > o.right || y < o.top || y > o.bottom) return false
      const c = getComputedStyle(top)
      const alpha = /^rgba\(.*,\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/.exec(c.backgroundColor)
      return Number(c.opacity) >= 0.9 && (/^(IMG|VIDEO|CANVAS|IFRAME)$/.test(top.tagName) || !alpha || Number(alpha[1] ?? alpha[2]) >= 0.9)
    }
    const asked = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]].map(([fx, fy]) => [r.x - dx + r.w * fx, r.y - dy + r.h * fy])
      .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)
    return asked.length > 0 && asked.every(([x, y]) => {
      for (const top of document.elementsFromPoint(x, y)) {
        if (el.contains(top)) return false
        if (!top.contains(el) && solid(top, x, y)) return true
      }
      return false
    })
  }

  /** Something lies over some of it: a dialog, the veil around one, a message. */
  const partly = (/** @type {Element} */ el, /** @type {Rect} */ r) => [0.02, 0.25, 0.5, 0.75, 0.98].some((fx) => [0.1, 0.5, 0.9].some((fy) => {
    const top = document.elementFromPoint(r.x - dx + r.w * fx, r.y - dy + r.h * fy)
    return !!top && !el.contains(top) && !top.contains(el)
  }))

  const KINDS = /** @type {const} */ ({ header: 'header,[role=banner]', footer: 'footer,[role=contentinfo]', nav: 'nav,[role=navigation]', aside: 'aside,[role=complementary]' })
  const NAMES = { header: 'Header', footer: 'Footer', nav: 'Menu', aside: 'Side bar' }
  const ROLES = { banner: 'header', contentinfo: 'footer', navigation: 'nav', complementary: 'aside' }
  /** With a role it is that and not its tag: `<nav role="tablist">`, `<header role="presentation">`. */
  const kindOf = (/** @type {Element} */ el) => {
    const role = el.getAttribute('role')
    return /** @type {keyof typeof NAMES | undefined} */ (role ? ROLES[/** @type {keyof typeof ROLES} */ (role)] : el.tagName.toLowerCase())
  }

  /** Does it belong to the page, and not to something in its content? */
  const ofPage = (/** @type {Element} */ el, /** @type {keyof typeof NAMES} */ kind, /** @type {Rect} */ r) => {
    if (el.closest('article,dialog,[role=article],[role=dialog],[role=alertdialog],[aria-modal=true],[popover],li,td,blockquote,details')) return false
    const top = kind === 'header' || kind === 'footer'
    const tall = r.h >= innerHeight / 2
    if (top && r.w < size.w * 0.4 && !tall) return false
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const [o, c] = [box(a), getComputedStyle(a)]
      if (c.display === 'contents' || c.display === 'inline') continue
      const card = parseFloat(c.borderTopWidth) + parseFloat(c.borderLeftWidth) > 1 || c.boxShadow !== 'none' || (parseFloat(c.borderTopLeftRadius) > 0 && c.backgroundColor !== 'rgba(0, 0, 0, 0)')
      // Around it alone it is no card.
      if (card && !whole(o) && o.w * o.h > r.w * r.h * 1.5) return false
      if (!a.matches('main,section,[role=main],[role=region]')) continue
      // Some wrap the whole app in one of these. Otherwise a header in there is a heading, and a menu a few tabs.
      const wide = (top ? o : r).w >= size.w * 0.9
      if (kind === 'header' ? !wide || o.y > 4 : kind === 'footer' ? !wide || o.y + o.h < size.h - 4 : !tall && !(wide && (r.y <= 4 || r.y + r.h >= size.h - 4))) return false
    }
    return true
  }

  // Said of how it looks or stands, now or on this page. The rest of the names has to be there tomorrow.
  const STATE = /^(active|open|opened|close|closed|scrolled|collapsed|expanded|hidden|visible|shown?|loading|loaded|ready|stuck|sticky|fixed|shrink|shrunk|pinned|unpinned|selected|current|focus|disabled|dark|light|transparent|animated)$/i
  const LOOKS = /^-?(m|p|w|h|z|gap|text|bg|font|flex|grid|col|row|items|justify|self|place|rounded|border|shadow|space|min|max|leading|tracking|opacity|overflow|size|backdrop|transition|duration|ease|translate|ring|divide|order|basis|grow|shrink|object|print)([trblxyse]|-[xy])?-|^-?(top|left|right|bottom|inset|content)(-[xy])?-(\d|px|auto|full|none|center|start|end|between|around|evenly)/
  const PLAIN = /^(flex|grid|block|inline|inline-flex|absolute|relative|static|truncate|uppercase|italic|underline|container|contents|border|shadow|rounded|transition|backdrop-blur|antialiased|isolate|group|peer)$/
  /** What these write behind it is made anew by every build. */
  const TOOLS = /^(css|sc|svelte|jsx|astro|ember|emotion|jss|s|radix|headlessui)(-|$)/
  /** Digits between letters, or capitals no word has: a1B2c, kXyZab. */
  const random = (/** @type {string} */ s) => /^\d+$/.test(s) || (s.length > 3 && /\d/.test(s) && /[a-z]/i.test(s) && !/^[a-z]+\d{1,2}$/i.test(s)) ||
    (s.length > 4 && !/^([a-z]+|[A-Z]+|[A-Z][a-z]+)([A-Z][a-z]{2,}|[A-Z]{2,})*$/.test(s))
  const stable = (/** @type {string} */ name) => {
    if (!/^[A-Za-z_][\w-]*$/.test(name) || /^(is|has|js|no)-/.test(name) || STATE.test(name) || TOOLS.test(name)) return ''
    // `Header_root__a1B2c` and `header--home` are both the header.
    const words = name.split('--')[0].split(/([_-]+)/)
    const kept = words.flatMap((w, i) => (i % 2 || !w || random(w) ? [] : [`${i ? words[i - 1] : ''}${w}`]))
    while (kept.length > 1 && STATE.test(kept[kept.length - 1].replace(/^[_-]+/, ''))) kept.pop()
    return kept.join('').replace(/^[_-]+/, '')
  }
  const keyOf = (/** @type {Element} */ el, /** @type {string} */ kind) => {
    const id = stable(el.id)
    return kind + (id && id === el.id ? `#${id}` : [...new Set([...el.classList].filter((c) => !LOOKS.test(c) && !PLAIN.test(c)).map(stable).filter(Boolean))].slice(0, 3).map((c) => `.${c}`).join(''))
  }

  /** @type {string[]} */
  const bad = []
  /** @type {Set<string>} */
  const found = new Set()
  /** @type {{ el: Element, part: Part }[]} */
  const all = []
  const add = (/** @type {Element} */ el, /** @type {string} */ key, /** @type {string} */ name, /** @type {(r: Rect) => boolean} */ fits) => {
    if (all.some((o) => o.el === el) || !shown(el)) return false
    const v = cut(el)
    if (!v) return false
    const [l, t] = [Math.max(0, Math.round(v.l + dx)), Math.max(0, Math.round(v.t + dy))]
    const r = { x: l, y: t, w: Math.min(size.w, Math.round(v.r + dx)) - l, h: Math.min(size.h, Math.round(v.b + dy)) - t }
    if (r.w <= 0 || r.h <= 0 || r.w * r.h >= size.w * size.h * 0.8 || !fits(r) || covered(el, r)) return false
    all.push({ el, part: { key, name, ...r, ...(partly(el, r) ? { over: true } : {}) } })
    return true
  }
  for (const [name, selector] of Object.entries(named)) {
    try {
      for (const el of document.querySelectorAll(selector)) if (add(el, name, name, () => true)) found.add(name)
    } catch {
      bad.push(name)
    }
  }
  for (const el of document.querySelectorAll(Object.values(KINDS).join())) {
    const kind = kindOf(el)
    if (!kind || !(kind in NAMES)) continue
    const label = (el.getAttribute('aria-label') ?? '').trim().replace(/\s+/g, ' ')
    add(el, keyOf(el, kind), label && label.length <= 30 ? label : NAMES[kind], (r) => ofPage(el, kind, r))
  }

  const holds = (/** @type {Rect} */ a, /** @type {Rect} */ b) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h
  const meet = (/** @type {Rect} */ a, /** @type {Rect} */ b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const inside = (/** @type {typeof all[0]} */ a, /** @type {typeof all[0]} */ b) => {
    // A bar that stands at the other end of the window may still be written inside the header.
    if (b.el.contains(a.el)) return meet(a.part, b.part)
    return !a.el.contains(b.el) && holds(b.part, a.part) && !(holds(a.part, b.part) && all.indexOf(a) < all.indexOf(b))
  }
  const outer = all.filter((a) => !all.some((b) => a !== b && inside(a, b)))
  /** @type {Map<string, number>} */
  const times = new Map()
  const parts = outer.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).map(({ part }) => {
    const n = (times.get(part.key) ?? 0) + 1
    times.set(part.key, n)
    return n > 1 ? { ...part, key: `${part.key}:${n}` } : part
  })
  return { parts, bad, found: [...found] }
}
