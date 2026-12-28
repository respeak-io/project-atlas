/** The controls every view is made of. What they look like is in style.css, under the same names. */
import type { Ctx } from './ctx'
import { KIND_ICON } from './device'
import { type Child, h } from './dom'
import { type Icon, icon } from './icons'
import { slidingThumb } from './motion'

/** A button that is an icon. `key`: the key that does the same, shown in its tip. */
export const iconButton = (name: string, i: Icon, onclick: (e: MouseEvent) => void, { key, pressed, size = 15 }: { key?: string; pressed?: boolean; size?: number } = {}) =>
  h('button', { class: 'ib', type: 'button', 'aria-label': name, 'data-tip': name, 'data-key': key, 'aria-pressed': pressed === undefined ? null : String(pressed), onclick }, icon(i, size))

export interface Choice<T extends string> {
  id: T
  name: string
  icon?: Icon
  /** Only the icon is seen; the name is its tip. */
  bare?: boolean
  tip?: string
  key?: string
}

/** One out of a few, with a thumb that slides to it. `nav`: the choices are places, not settings. */
export function segmented<T extends string>(label: string, choices: readonly Choice<T>[], pick: (id: T) => void, { nav = false } = {}) {
  const counts = new Map<T, HTMLElement>()
  const buttons = choices.map((c) => {
    const count = h('span', { class: 'n', hidden: true })
    counts.set(c.id, count)
    return h('button', { type: 'button', 'data-id': c.id, 'aria-label': c.bare ? c.name : null, 'data-tip': c.tip ?? (c.bare ? c.name : null), 'data-key': c.key, onclick: () => pick(c.id) },
      c.icon && icon(c.icon), !c.bare && h('span', { class: 'l' }, c.name), count)
  })
  const el = h(nav ? 'nav' : 'div', { class: 'seg', role: nav ? null : 'group', 'aria-label': label }, ...buttons)
  const place = slidingThumb(el)
  return {
    el,
    set(id: T | null) {
      for (const b of buttons) {
        const on = b.dataset.id === id
        if (!nav) b.setAttribute('aria-pressed', String(on))
        else if (on) b.setAttribute('aria-current', 'page')
        else b.removeAttribute('aria-current')
      }
      place()
    },
    count(id: T, n: number | null, warn = false) {
      const el = counts.get(id)!
      const text = n === null ? '' : String(n)
      if (el.textContent === text) return
      el.textContent = text
      el.hidden = n === null
      el.classList.toggle('is-warn', warn)
      place(false)
    },
  }
}

/** All, or one device, as icons. Nothing for an atlas with a single device. `update` after each change of state. */
export function deviceSwitch(ctx: Ctx) {
  if (ctx.devices.length < 2) return { el: null, update() {} }
  const seg = segmented('Device', [
    { id: '', name: 'All', tip: 'All devices' },
    ...ctx.devices.map((d) => ({ id: d.id, name: d.label, icon: KIND_ICON[d.kind], bare: true, tip: `${d.label}, ${d.count} ${d.count === 1 ? 'screen' : 'screens'}` })),
  ], (id) => ctx.go({ device: id || null }))
  const update = () => seg.set(ctx.state.device ?? '')
  update()
  return { el: seg.el, update }
}

/** Every page in its whole height, on the map and on the sheet. Nothing when no page is longer than its window. */
export function pagesSwitch(ctx: Ctx) {
  const long = ctx.atlas.screens.some((s) => {
    const d = ctx.atlas.devices[s.device]
    return s.size.h > ((s.size.w * d.height) / d.width) * 1.25
  })
  if (!long) return { el: null, update() {} }
  const el = h('button', { class: 'btn pages', type: 'button', 'aria-label': 'Full pages', 'aria-keyshortcuts': 'F', 'data-key': 'F', onclick: () => ctx.go({ full: !ctx.state.full }) }, icon('unfold', 13), h('span', { class: 'l' }, 'Full pages'))
  const update = () => {
    el.setAttribute('aria-pressed', String(ctx.state.full))
    el.dataset.tip = ctx.state.full ? 'Only the first window of each page' : 'Every page in its whole height'
  }
  update()
  return { el, update }
}

/** Looks like a field and opens the search, which lies over it. */
export const findField = (ctx: Ctx): HTMLButtonElement => {
  const b = h('button', { class: 'field field--find', type: 'button', 'data-find': true, 'aria-label': 'Find a screen or button', 'aria-keyshortcuts': '/', onclick: () => ctx.find(b) },
    icon('search'), h('span', { class: 'l' }, 'Find a screen or button'), h('kbd', {}, '/'))
  return b
}

/** The colour of an area. */
export const areaDot = (ctx: Ctx, area: string) => h('i', { class: 'dot', style: { '--hue': ctx.hue(area) } })

/**
 * A panel that opens at `anchor` and closes on Escape, on a press elsewhere, and when the focus leaves. Arrows
 * go through its buttons, from the current one on. The caller puts it in place: `.pop` is positioned, the rest
 * is in its own class.
 */
export function popover(anchor: HTMLElement, panel: HTMLElement) {
  panel.hidden = true
  panel.classList.add('pop')
  anchor.setAttribute('aria-expanded', 'false')
  let open: AbortController | null = null
  const close = (focus = false) => {
    if (!open) return
    open.abort()
    open = null
    panel.hidden = true
    anchor.setAttribute('aria-expanded', 'false')
    if (focus) anchor.focus()
  }
  const show = () => {
    if (open) return
    open = new AbortController()
    panel.hidden = false
    anchor.setAttribute('aria-expanded', 'true')
    const { signal } = open
    const inside = (t: EventTarget | null) => t instanceof Node && (panel.contains(t) || anchor.contains(t))
    // On the window and first: what is behind the panel hears nothing but shortcuts with a modifier.
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(Tab|Enter| |F\d+)$/.test(e.key)) return
      e.stopPropagation()
      if (e.key === 'Escape') close(true)
      else if (!walk(e.key)) return
      e.preventDefault()
    }, { capture: true, signal })
    addEventListener('pointerdown', (e) => inside(e.target) || close(), { capture: true, signal })
    panel.addEventListener('focusout', (e) => e.relatedTarget && !inside(e.relatedTarget) && close(), { signal })
    panel.querySelector<HTMLElement>('[aria-current]')?.focus()
  }
  /** To the next button and from the last to the first; false for a key that is none of these. */
  const walk = (key: string): boolean => {
    if (!/^(ArrowUp|ArrowDown|Home|End)$/.test(key)) return false
    const all = [...panel.querySelectorAll<HTMLElement>('button:enabled')].filter((b) => b.offsetWidth)
    const i = all.indexOf(document.activeElement as HTMLElement)
    all.at({ ArrowUp: i < 0 ? -1 : i - 1, ArrowDown: (i + 1) % all.length, Home: 0, End: -1 }[key]!)?.focus()
    return true
  }
  anchor.addEventListener('click', () => (open ? close() : show()))
  return { show, close, isOpen: () => !!open }
}

export interface Nothing {
  icon: Icon
  title: string
  /** What to say, and beneath it the path, address or command that is meant. */
  text: Child | Child[]
  code?: string
  actions?: Child[]
  /** Something went wrong; otherwise there is just nothing here. */
  wrong?: boolean
}

/** A view, or a part of one, with nothing in it: what is missing, and what to do next. */
export const nothing = ({ icon: i, title, text, code, actions = [], wrong = false }: Nothing) =>
  h('div', { class: `empty${wrong ? ' is-wrong' : ''}`, role: wrong ? 'alert' : null },
    h('span', { class: 'empty-icon' }, icon(i, 20)),
    h('h2', {}, title),
    h('p', {}, ...[text].flat()),
    code && h('code', {}, code),
    actions.length > 0 && h('div', { class: 'empty-do' }, ...actions))

export const button = (name: string, onclick: () => void, { icon: i, primary = false, key }: { icon?: Icon; primary?: boolean; key?: string } = {}) =>
  h('button', { class: `btn${primary ? ' btn--primary' : ''}`, type: 'button', onclick }, i && icon(i), name, key && h('kbd', {}, key))
