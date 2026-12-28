/**
 * Runs INSIDE every page and frame before its own scripts (`addInitScript`): tells the capture what
 * is pressed, through the binding `__atlasPress`, which survives a navigation.
 *
 * `click` alone covers the mouse, Enter and Space on a button, and Enter in a form (the browser
 * clicks the form's submit button). `pointerdown` and `keydown` are for what reacts earlier and may
 * be gone when the click comes; `submit` for a form without a button.
 *
 * @typedef {{ where: string, kind: 'link' | 'button' | null, label: string | null,
 *   spot: { x: number, y: number, w: number, h: number, label: string, kind: 'link' | 'button' } | null,
 *   late: boolean, first: boolean, field?: boolean }} Press
 *   `spot`: the element as the last picture shows it, null when it is not on that picture.
 *   `late`: the press before this one brought it up, as a menu does with its entries.
 *   `first`: starts a press; the events after it belong to the same one.
 *   `field`: something was clicked to fill it in, not to go anywhere.
 */
export function recordPresses() {
  const PRESS =
    'a[href],button,summary,input[type=submit],input[type=button],input[type=image],[role=button],[role=link],[role=tab],[role=menuitem],[role=switch]'
  // They move the focus or the page, or do nothing alone.
  const IDLE = /^(|Tab|Shift|Control|Alt|AltGraph|Meta|CapsLock|Arrow\w+|Home|End|Page\w+|Dead|Unidentified)$/
  const say = (/** @type {any} */ el) =>
    (el.getAttribute('aria-label') || el.innerText || el.labels?.[0]?.innerText || (/^(checkbox|radio)$/.test(el.type) ? '' : el.value) || el.title || el.alt ||
      el.querySelector('img[alt]:not([alt=""])')?.alt || el.querySelector('svg title')?.textContent || '')
      .trim().replace(/\s+/g, ' ').slice(0, 80)
  const kindOf = (/** @type {Element} */ el) => (el.tagName === 'A' && el.hasAttribute('href') ? 'link' : 'button')
  const name = (/** @type {Element} */ el) => `${kindOf(el)} ${say(el)}`
  const inSight = () => [...document.querySelectorAll(PRESS)].filter((el) => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }))
  const w = /** @type {any} */ (window)

  /** @typedef {{ there: Map<Element, string>, risen: Set<Element>, until: number }} Turn */
  let clicked = true
  /** The press before this one, and this one. @type {Turn | null} */
  let before = null
  /** @type {Turn | null} */
  let turn = null
  // Only until the mouse moves on: what appears after that may be there because of the mouse.
  const watch = (/** @type {Turn} */ t) => {
    if (t !== turn || performance.now() > t.until) return
    for (const el of inSight()) if (!t.there.has(el)) t.risen.add(el)
    requestAnimationFrame(() => watch(t))
  }
  for (const type of ['pointermove', 'wheel']) addEventListener(type, () => turn && (turn.until = 0), { capture: true, passive: true })

  const heard = (/** @type {Event} */ e) => {
    const key = e.type === 'keydown' ? (/** @type {KeyboardEvent} */ (e).key ?? '') : null
    const path = /** @type {any[]} */ (e.composedPath())
    if (key !== null) {
      if (IDLE.test(key)) return
      const typing = path[0]?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(path[0]?.tagName)
      if (typing && !['Enter', 'Escape', ' '].includes(key)) return
    }
    /** @type {Map<Element, any> | undefined} */
    const known = w.__atlasSpots
    // The innermost one: a button inside a link is not the link, on the picture or not. Any other
    // key is a shortcut, whatever has the focus.
    const el = key === null || key === 'Enter' || key === ' ' ? path.find((n) => n instanceof Element && (known?.has(n) || n.matches(PRESS))) : null
    if (!el && (e.type === 'pointerdown' || key === ' ')) return
    const first = e.type !== 'submit' && (e.type !== 'click' || clicked)
    if (first && window === top) {
      before = turn
      // The second entry pressed in an open menu came up with the first.
      const same = el && before?.risen.has(el) ? before.risen : []
      turn = { there: new Map(inSight().map((x) => [x, name(x)])), risen: new Set(same), until: performance.now() + 10_000 }
      requestAnimationFrame(watch.bind(null, turn))
    }
    if (e.type !== 'submit') clicked = e.type === 'click'

    let spot = known?.get(el) ?? null
    const kind = el ? kindOf(el) : null
    const label = el ? say(el) : null
    let late = !!el && !spot && !!before?.risen.has(el)
    if (el && known && !spot) {
      // Drawn anew since the picture: the same button is another element. Only one that is gone from
      // the page can have been replaced, so a second button of the same name is not mistaken for it.
      const r = el.getBoundingClientRect()
      const far = (/** @type {any} */ s) => Math.abs(s.x - r.left - scrollX) + Math.abs(s.y - r.top - scrollY)
      const gone = [...known].filter(([k, s]) => !k.isConnected && s.kind === kind && s.label === label)
        .map(([, s]) => s).sort((a, b) => far(a) - far(b))
      if (gone.length === 1 || (gone.length && far(gone[0]) < 8)) spot = gone[0]
      if (gone.length || [...(before?.there ?? [])].some(([k, n]) => !k.isConnected && n === `${kind} ${label}`)) late = false
    }
    const field = !el && e.type === 'click' && path.some((n) => n instanceof Element && n.matches('input,select,textarea,label,[contenteditable],[role=radio],[role=checkbox]'))
    const hash = /^#!?\//.test(location.hash) ? location.hash.split('?')[0] : ''
    w.__atlasPress?.({ where: location.pathname + hash, kind, label, spot, late, first, field })?.catch?.(() => {})
  }
  for (const type of ['pointerdown', 'keydown', 'click', 'submit']) addEventListener(type, heard, true)
}
