/** The lists beside a large picture: what leads here, and where its doors lead; and the wires between them and it. */
import { button, iconButton } from '../controls'
import type { Ctx, Edge, Rect } from '../ctx'
import { h, svg } from '../dom'
import { hosted } from '../host'
import { icon } from '../icons'
import type { Asks } from './doors'
import { briefly, LIKE, type Missing, NOT_RECORDED, wordsOf } from './logic'
import { copy, plural, thumb } from './parts'
import { bend, inset } from './placing'

/** As many as have a key. */
const FEW = 9

export interface Ways { own: Edge[]; menu: Edge[] }

/** `gone`: lights the doors to a page without a picture; `seek`: goes to the first of them; `add`: the host is to have them captured. */
interface Lost { gone(path: string | null): void; seek(to: Missing): void; add(pages: string[]): void }

export function wayLists(ctx: Ctx, asks: Pick<Asks, 'follow' | 'light'> & Lost) {
  const into = h('section', { class: 'ways is-in', 'aria-label': 'Reached from' })
  const out = h('section', { class: 'ways is-out', 'aria-label': 'Leads to' })
  let onFold = () => {}

  function card(e: Edge, end: string, n?: number) {
    const s = ctx.screen(end)!
    const came = end === e.from
    const label = e.via ? briefly(e.label) || 'Without a label' : NOT_RECORDED
    const all = e.via ? wordsOf(e.label) || label : label
    return h('button', {
      class: `way${e.step ? ' is-step' : ''}`, type: 'button', 'data-to': end, 'data-beside': came ? 'left' : 'right', 'aria-keyshortcuts': n,
      onclick: () => asks.follow(end), onpointerenter: () => asks.light(end, came), onpointerleave: () => asks.light(null),
      onfocus: () => asks.light(end, came), onblur: () => asks.light(null),
    },
      h('span', { class: `way-pic is-${ctx.kind(s.device)}` }, thumb(ctx, s)),
      h('span', { class: 'way-text' }, h('b', {}, s.title),
        h('span', { class: 'way-by' }, n ? h('kbd', {}, String(n)) : null, h('span', { class: 'way-off' }, icon('arrowDown', 10)), h('span', { class: 'way-label', 'data-tip': all.length > 18 || e.like ? `${all}${e.like ? `. ${LIKE}.` : ''}` : null }, label))))
  }

  /** The menu of every page leads to the same screens: their names are enough. */
  const menu = (edges: readonly Edge[], end: (e: Edge) => string) => edges.length > 0 && h('details', { class: 'ways-menu', ontoggle: () => onFold() },
    h('summary', {}, `${edges.length} through the menu`),
    ...edges.map((e) => h('button', { class: 'link', type: 'button', onclick: () => asks.follow(end(e)) }, ctx.screen(end(e))!.title)))

  function fill(el: HTMLElement, name: string, { own, menu: rest }: Ways, end: (e: Edge) => string, keys: boolean) {
    const cards = own.map((e, i) => card(e, end(e), keys && i < 9 ? i + 1 : undefined))
    const first = cards.length > FEW + 1 ? FEW : cards.length
    const more = cards.length > first && h('button', { class: 'link ways-more', type: 'button', onclick: () => {
      ;(more as HTMLElement).replaceWith(...cards.slice(first))
      cards[first].focus({ preventScroll: true })
      onFold()
    } }, `${cards.length - first} more`)
    el.replaceChildren(h('h3', {}, name), ...cards.slice(0, first), more || '', menu(rest, end) || '')
    el.scrollTop = 0
  }

  /** The app around the viewer can have them captured. A viewer on its own can only say which they are. */
  function fetchThem(pages: string[]) {
    if (hosted) return button(`Add ${pages.length === 1 ? 'it' : `all ${pages.length}`} to the atlas`, () => asks.add(pages), { icon: 'plus' })
    const b = button(`Copy ${pages.length === 1 ? 'the address' : 'the addresses'}`, async () => {
      const ok = await copy(pages.join('\n'))
      b.lastChild!.textContent = ok ? `Copied ${plural(pages.length, 'address', 'addresses')}` : 'Copying is not allowed here'
    }, { icon: 'copy' })
    b.dataset.tip = 'For the config of the atlas, or for the agent that keeps it'
    return b
  }

  return {
    into, out,
    /** Called when a list has become longer or shorter. */
    set onFold(fn: () => void) {
      onFold = fn
    },
    /** Links that were seen and lead to a page nobody took a picture of. Left unsaid, they look overlooked. */
    missing(all: readonly Missing[]) {
      out.querySelector('.ways-gone')?.remove()
      if (!all.length) return
      out.append(h('details', { class: 'ways-menu ways-gone', ontoggle: () => onFold() },
        h('summary', { 'data-tip': 'These links lead to pages of the app that have no picture in this capture' }, `${all.length} not captured`),
        ...all.map((m) => h('div', { class: 'gone-row', 'data-beside': 'left', onpointerenter: () => asks.gone(m.path), onpointerleave: () => asks.gone(null), onfocusin: () => asks.gone(m.path), onfocusout: () => asks.gone(null) },
          h('button', { class: 'link', type: 'button', 'data-tip': m.label || null, onclick: () => asks.seek(m) }, m.path),
          hosted && all.length > 1 && iconButton(`Add only ${m.path}`, 'plus', () => asks.add([m.path]), { size: 12 }))),
        fetchThem(all.map((m) => m.path))))
      onFold()
    },
    show(ins: Ways, outs: Ways) {
      fill(into, ins.own.length ? 'Reached from' : ins.menu.length ? 'Reached from every page' : 'Opened by its address', ins, (e) => e.from, false)
      fill(out, outs.own.length ? 'Leads to' : outs.menu.length ? 'Leads nowhere but the menu' : 'Leads nowhere else', outs, (e) => e.to, true)
    },
  }
}

export interface Wired {
  frame: Rect
  /** Of the corners of the picture, and of what is around it. */
  radius: number
  rim: number
  scroll: number
  k: number
}

const RIM = 9

/** More leads than that across a page would strike out its text: then only the one that is asked about. */
const CALM = 5

/** Drawn anew for every place of the lists, of the picture, and of the page in it. */
export function wireLayer(stage: HTMLElement, into: HTMLElement, out: HTMLElement) {
  const el = svg('svg', { class: 'wires', 'aria-hidden': 'true' })
  const wire = (cls: string, to: string, d: string, x: number, y: number, at?: [number, number]) => svg('g', { class: `wire ${cls}`, 'data-to': to },
    svg('path', { d }), svg('path', { class: 'wire-tip', d: `M${x - 1} ${y - 4.5}l7 4.5l-7 4.5z` }), at && svg('circle', { cx: at[0], cy: at[1], r: 2.5 }))

  /** `leads` are the parts of the wires that lie on the page: only a way with a card has one. */
  function draw(own: readonly Edge[], leads: Iterable<Element>, { frame, radius, rim, scroll, k }: Wired) {
    const o = stage.getBoundingClientRect()
    const right = frame.x + frame.w
    const kids: SVGElement[] = []
    const seen = (list: HTMLElement) => {
      const box = list.getBoundingClientRect()
      return [...list.querySelectorAll<HTMLElement>(':scope > .way')].map((card) => {
        const r = card.getBoundingClientRect()
        const y = r.top + r.height / 2
        return { card, r, y: y - o.top, on: box.width > 0 && y > box.top && y < box.bottom }
      })
    }
    const cards = seen(out)
    for (const l of leads) l.classList.toggle('is-on', cards.some((c) => c.on && c.card.dataset.to === l.getAttribute('data-to')))
    cards.forEach(({ card, r, y, on }, i) => {
      const e = own[i]
      const from = e.rect ? (e.rect.y + e.rect.h / 2) * k - scroll : null
      const off = from === null ? '' : from < 5 ? 'up' : from > frame.h - 5 ? 'down' : ''
      card.classList.toggle('is-up', off === 'up')
      card.classList.toggle('is-down', off === 'down')
      if (from === null || off || !on) return
      const x = right - inset(from, frame.h, radius)
      const end = r.left - o.left - RIM
      kids.push(wire(e.step ? 'is-step' : '', e.to, bend(x, frame.y + from, end, y), end, y))
    })
    const outs = kids.length
    // What leads here ends where the page begins to be read, not at one place of it.
    const left = frame.x - rim - RIM
    const mid = frame.y + frame.h / 2
    for (const { card, r, y, on } of seen(into)) if (on) kids.push(wire('is-was', card.dataset.to!, bend(r.right - o.left + 6, y, left, mid + (y - mid) * 0.25), left, mid + (y - mid) * 0.25))
    stage.classList.toggle('is-busy', outs > CALM)
    el.replaceChildren(...kids)
  }
  return { el, draw, clear: () => el.replaceChildren() }
}
