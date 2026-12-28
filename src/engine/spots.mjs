/**
 * Runs INSIDE the page (`page.evaluate(collectSpots, …)`): every link and button on the picture,
 * with the part of its box that can be seen. Self-contained, Playwright sends its source.
 *
 * Boxes are in the picture's coordinates: the document's, or the window's when the picture shows
 * only the window (`fold`). `height` is where the picture ends.
 *
 * They are also kept on `window.__atlasSpots` (element → box, label, kind), so that a click recorded
 * later is drawn where the element stood when the picture was taken (presses.mjs).
 * `window.__atlasModal`: a dialog was open over the page. `window.__atlasCut`: what can be seen of a
 * box, for varies.mjs.
 *
 * @param {{ fold?: boolean, height?: number }} [picture]
 */
export function collectSpots({ fold = false, height = Infinity } = {}) {
  const PRESS =
    'a[href],button,summary,input[type=submit],input[type=button],input[type=image],[role=button],[role=link],[role=tab],[role=menuitem],[role=switch]'
  const known = new Map()
  const spots = []
  const say = (/** @type {any} */ el) =>
    (el.getAttribute('aria-label') || el.innerText || el.labels?.[0]?.innerText || (/^(checkbox|radio)$/.test(el.type) ? '' : el.value) || el.title || el.alt ||
      el.querySelector('img[alt]:not([alt=""])')?.alt || el.querySelector('svg title')?.textContent || '')
      .trim().replace(/\s+/g, ' ').slice(0, 80)
  const shown = (/** @type {Element} */ el) => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })
  const is = (/** @type {Element} */ el, /** @type {string} */ sel) => {
    try {
      return el.matches(sel)
    } catch {
      return false
    }
  }
  const [dx, dy] = fold ? [0, 0] : [scrollX, scrollY]
  const root = document.documentElement
  const bodyClips = getComputedStyle(root).overflowX !== 'visible'

  /**
   * What is left of a box after every ancestor that cuts its content. In window coordinates.
   * `inner`: a box inside the element, such as some of its text, which the element cuts as well.
   * `least`: less than this, high or wide, is nothing to press.
   */
  const visible = (/** @type {Element} */ el, /** @type {DOMRect | undefined} */ inner = undefined, least = 4) => {
    const r = inner ?? el.getBoundingClientRect()
    let [l, t, ri, b] = [Math.max(r.left, -dx), Math.max(r.top, -dy), Math.min(r.right, innerWidth - dx), Math.min(r.bottom, height - dy)]
    // An absolute or fixed box escapes ancestors below its containing block.
    let position = inner ? 'static' : getComputedStyle(el).position
    let top = !inner && (is(el, ':modal') || is(el, ':popover-open'))
    for (let a = inner ? el : el.parentElement; a && a !== root && !top; a = a.parentElement) {
      const c = getComputedStyle(a)
      const holds = c.transform !== 'none' || c.filter !== 'none' || c.perspective !== 'none' ||
        /paint|layout|strict|content/.test(c.contain) || /transform|filter|perspective/.test(c.willChange)
      if (!holds && (position === 'fixed' || (position === 'absolute' && c.position === 'static'))) continue
      position = c.position
      top = is(a, ':modal') || is(a, ':popover-open')
      // The body's overflow belongs to the window unless <html> has one of its own.
      if (/^(inline|contents)$/.test(c.display) || (a === document.body && !bodyClips)) continue
      const [cutX, cutY] = [c.overflowX !== 'visible', c.overflowY !== 'visible']
      if (!cutX && !cutY) continue
      const p = a.getBoundingClientRect()
      const box = /** @type {HTMLElement} */ (a)
      const [kx, ky] = [box.offsetWidth ? p.width / box.offsetWidth : 1, box.offsetHeight ? p.height / box.offsetHeight : 1]
      if (cutX) {
        l = Math.max(l, p.left + a.clientLeft * kx)
        ri = Math.min(ri, p.left + (a.clientLeft + a.clientWidth) * kx)
      }
      if (cutY) {
        t = Math.max(t, p.top + a.clientTop * ky)
        b = Math.min(b, p.top + (a.clientTop + a.clientHeight) * ky)
      }
    }
    return ri - l < least || b - t < least ? null : { l, t, r: ri, b }
  }

  // Behind an open dialog nothing can be pressed, also below the window's edge where the test
  // further down cannot look.
  const controls = [...document.querySelectorAll(PRESS)].filter(shown)
  // Not every library says `aria-modal`. Those that leave it out hide all the rest from screen readers.
  const alone = (/** @type {Element} */ d) => {
    const rest = controls.filter((el) => !d.contains(el))
    return rest.length > 0 && rest.every((el) => el.closest('[aria-hidden=true],[inert]'))
  }
  const modal = [...document.querySelectorAll('dialog,[aria-modal=true],[role=dialog],[role=alertdialog]')]
    .filter((d) => (is(d, ':modal') || d.hasAttribute('data-atlas-open') || d.getAttribute('aria-modal') === 'true' || (d.hasAttribute('role') && alone(d))) && shown(d) && visible(d))
    .at(-1)

  for (const el of controls) {
    if (el.closest('[inert]') || (modal && !modal.contains(el))) continue
    const v = visible(el)
    if (!v) continue
    const [w, h] = [v.r - v.l, v.b - v.t]
    // Under a bar it cannot be pressed either. Outside the window nothing can be asked.
    const asked = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]]
      .map(([fx, fy]) => [v.l + w * fx, v.t + h * fy])
      .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)
      .map(([x, y]) => document.elementFromPoint(x, y))
    if (asked.length && !asked.some((top) => !top || el.contains(top) || top.contains(el))) continue
    const box = { x: Math.round(v.l + dx), y: Math.round(v.t + dy), w: Math.round(w), h: Math.round(h) }
    const href = el.tagName === 'A' ? el.getAttribute('href') : null
    const spot = { kind: href === null ? 'button' : 'link', label: say(el), ...box, href }
    known.set(el, spot)
    spots.push(spot)
  }
  Object.assign(window, { __atlasSpots: known, __atlasModal: !!modal, __atlasCut: visible })
  return spots
}
