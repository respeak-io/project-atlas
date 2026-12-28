/**
 * The tip of anything with `data-tip`, and `data-key` for the key that does the same. Inside something with
 * `data-beside` it stands on that side of it, or above it: below is the next one of a list.
 * With `data-cut` it only comes when the text of the element is cut off. One element for all,
 * because the browser's own `title` comes late, looks foreign and is not there for a keyboard.
 */
import { h } from './dom'

const WAIT = 420

/** One line too long, or more lines than there is room for. A line is up to a pixel higher than its box. */
const isCut = (el: Element) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1

export function wireTips(root: HTMLElement) {
  const tip = h('div', { class: 'tip', role: 'tooltip', id: 'tip', hidden: true })
  root.append(tip)
  let on: Element | null = null
  let timer = 0
  /** Just seen one: the next comes at once. */
  let warm = 0

  const hide = () => {
    clearTimeout(timer)
    if (!tip.hidden) warm = performance.now()
    tip.hidden = true
    on?.removeAttribute('aria-describedby')
    on = null
  }
  const show = (el: HTMLElement) => {
    const { tip: text, key, cut } = el.dataset
    if (!text || !el.isConnected || (cut !== undefined && !isCut(el))) return
    tip.replaceChildren(h('span', {}, text), ...(key ? [h('kbd', {}, key)] : []))
    tip.hidden = false
    if (el.getAttribute('aria-label') !== text) el.setAttribute('aria-describedby', 'tip')
    const row = el.closest<HTMLElement>('[data-beside]')
    const [a, b] = [(row ?? el).getBoundingClientRect(), tip.getBoundingClientRect()]
    const aside = row && (row.dataset.beside === 'left' ? a.left - 8 - b.width : a.right + 8)
    const [below, above] = [a.bottom + 7, a.top - 7 - b.height]
    const free = aside !== null && aside >= 6 && aside + b.width <= innerWidth - 6
    tip.style.left = `${free ? aside : Math.max(6, Math.min(innerWidth - b.width - 6, a.left + a.width / 2 - b.width / 2))}px`
    tip.style.top = `${free ? a.top + (a.height - b.height) / 2 : (row && above >= 6) || below + b.height >= innerHeight - 4 ? above : below}px`
  }
  const over = (t: EventTarget | null, wait: number) => {
    const el = t instanceof Element ? t.closest<HTMLElement>('[data-tip]') : null
    if (el === on) return
    hide()
    on = el
    if (el) timer = window.setTimeout(() => show(el), performance.now() - warm < 300 ? 0 : wait)
  }
  root.addEventListener('pointerover', (e) => e.pointerType === 'mouse' && over(e.target, WAIT))
  root.addEventListener('pointerleave', hide)
  root.addEventListener('focusin', (e) => e.target instanceof Element && e.target.matches(':focus-visible') && over(e.target, WAIT))
  root.addEventListener('focusout', hide)
  addEventListener('pointerdown', hide, true)
  addEventListener('keydown', hide, true)
  addEventListener('wheel', hide, { capture: true, passive: true })
}
