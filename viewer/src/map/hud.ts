/** What floats on the map: where you are on it, never what you look at. */
import { areaDot, deviceSwitch, findField, iconButton, pagesSwitch, popover } from '../controls'
import type { Ctx, Edge, Screen } from '../ctx'
import { KIND_ICON } from '../device'
import { type Child, h } from '../dom'
import { hosted } from '../host'
import { icon } from '../icons'
import { briefly, LIKE, NOT_RECORDED } from '../views/logic'
import { windowOf } from '../views/parts'
import type { Region } from './layout'
import { NUMBERED } from './draw'
import { mini } from './mini'
import { isWalk, type WayKind, type Ways } from './ways'

export type Layer = WayKind | 'changed'
export type Layers = Record<Layer, boolean>

interface Does {
  zoom(by: number): void
  whole(): void
  area(id: string): void
  layer(id: Layer, on: boolean): void
  open(id: string): void
  close(): void
  show(id: string): void
  heat(e: Edge | null): void
  /** To this point of the plan. */
  look(x: number, y: number): void
}

const LAYERS: { id: Layer; name: string; tip: string }[] = [
  { id: 'walked', name: 'Walked', tip: 'Ways somebody walked in a journey of the capture' },
  { id: 'links', name: 'Links', tip: 'Other links and buttons between screens' },
  { id: 'menu', name: 'Menu', tip: 'What a menu or footer offers on most screens' },
  { id: 'changed', name: 'Changed', tip: 'Screens that look different from the earlier capture' },
]
/** As many rows of "Reached from" are shown before somebody asks for the rest. */
const FIRST = 6
const HINT = 'atlas-hint'
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

export function hud(ctx: Ctx, does: Does) {
  // Without a bar above, the search and the devices lie on the map.
  const field = hosted && findField(ctx)
  const devices = hosted ? deviceSwitch(ctx) : null
  if (field) field.classList.add('float')
  devices?.el?.classList.add('float')
  const pages = hosted ? pagesSwitch(ctx) : null
  pages?.el?.classList.add('float')

  const touch = matchMedia('(hover: none)').matches
  const hint = h('p', { class: 'float map-hint', hidden: known() }, icon('pointer', 13), touch ? 'Tap a screen to see where it leads, tap it again to open it' : 'Click a screen to see where it leads, double click to open it')

  // Where on the map
  const here = h('span', { class: 'map-here' }, 'All areas')
  const hereDot = h('i', { class: 'dot is-all' })
  const jump = h('button', { class: 'float map-jump', type: 'button', 'aria-haspopup': 'true' }, hereDot, here, icon('chevronDown', 12))
  const list = h('div', { class: 'map-areas' })
  const pop = popover(jump, list)
  let regions: Region[] = []
  let at: string | null | undefined
  const area = (id: string | null, dot: HTMLElement, name: string, n: number) => h('button', {
    class: 'item', type: 'button', 'data-area': id ?? '', onclick: () => {
      pop.close(true)
      if (id) does.area(id)
      else does.whole()
    },
  }, dot, h('span', {}, name), h('span', { class: 'n' }, String(n)))

  // The legend is the switch
  const chips = new Map(LAYERS.map(({ id, name, tip }) => {
    const n = h('span', { class: 'n' })
    const b = h('button', { class: `map-layer is-${id}`, type: 'button', 'data-tip': tip, 'aria-pressed': 'false', hidden: true, onclick: () => does.layer(id, b.getAttribute('aria-pressed') !== 'true') }, h('i'), h('span', { class: 'l' }, name), n)
    return [id, { b, n }] as const
  }))
  const layers = h('div', { class: 'float map-layers', role: 'group', 'aria-label': 'What is drawn' }, h('span', { class: 'map-layers-sign' }, icon('layers', 13)), ...[...chips.values()].map((c) => c.b))

  // How close
  const percent = h('button', { class: 'map-percent', type: 'button', 'data-tip': 'Show the whole map', 'data-key': '0', onclick: () => does.whole() }, 'Fit')
  const zoom = h('div', { class: 'float map-zoom', role: 'group', 'aria-label': 'Zoom' },
    iconButton('Zoom out', 'minus', () => does.zoom(1 / 1.6), { key: '-', size: 14 }), percent, iconButton('Zoom in', 'plus', () => does.zoom(1.6), { key: '+', size: 14 }))
  const small = mini(172, 128, does.look)
  const overview = h('div', { class: 'float map-overview' }, small.el)

  const card = h('section', { class: 'panel map-place map-scrolls', 'aria-label': 'Chosen screen', hidden: true })
  const tip = h('div', { class: 'map-tip', hidden: true, 'aria-hidden': 'true' })

  /** What the card says now: built again only when that changes. */
  let said = ''
  /** Whose picture it shows, or will in a moment. */
  let shown = ''
  let tipped: string | null = null

  const row = (e: Edge, id: string, sign: Child) => {
    const s = ctx.screen(id)!
    const label = e.label ? briefly(e.label) : e.via ? '' : NOT_RECORDED
    return h('li', {}, h('button', {
      class: 'map-way', type: 'button', 'data-to': id, onclick: () => does.show(id),
      onpointerenter: () => does.heat(e), onpointerleave: () => does.heat(null), onfocus: () => does.heat(e), onblur: () => does.heat(null),
    }, sign, h('b', { 'data-tip': s.title, 'data-cut': true }, s.title), h('span', { class: 'map-way-label' }, label), e.like && h('i', { class: 'map-like', role: 'img', 'aria-label': LIKE, 'data-tip': LIKE }, icon('link', 11)),
    isWalk(e) && h('i', { class: 'map-walk', role: 'img', 'aria-label': 'Pressed in the capture', 'data-tip': 'Pressed in the capture' })))
  }

  /** The first few, and a button for the others. */
  const ways = (name: string, rows: HTMLElement[], first: number, empty: string) => {
    const rest = rows.slice(first)
    const ul = h('ul', {}, ...rows.slice(0, first))
    const all = rest.length > 0 && h('button', { class: 'link map-more', type: 'button', onclick: () => {
      ul.append(...rest)
      rest[0].querySelector('button')!.focus()
      if (all) all.remove()
    } }, `${rest.length} more`)
    return [h('h3', {}, name, h('span', { class: 'n' }, String(rows.length))), rows.length ? ul : h('p', { class: 'map-none' }, empty), all]
  }

  function build(s: Screen, w: Ways, menuLinks: number, twins: readonly Screen[]) {
    const open = ctx.findings(s.id).filter((f) => f.status === 'open' || f.status === 'partly').length
    const rules = s.checks?.violations.length ?? 0
    const wrong = [open && many(open, 'open finding'), rules && many(rules, 'accessibility problem')].filter(Boolean).join(', ')
    const view = windowOf(ctx, s)
    const name = ctx.atlas.areas.find((a) => a.id === s.area)?.name ?? s.area
    const outs = w.outs.map((e, i) => row(e, e.to, h('span', { class: `map-num${i < NUMBERED ? '' : ' is-quiet'}` }, String(i + 1))))
    const ins = w.ins.map((e) => row(e, e.from, h('span', { class: 'map-num is-quiet' }, icon('cornerDownLeft', 10))))
    const hidden = menuLinks > 0 && !w.outs.some((e) => e.global)
    const img = h('img', { src: ctx.url(s.thumb), alt: '', draggable: 'false' })
    const pic = h('button', { class: `map-pic is-${ctx.kind(s.device)}`, type: 'button', tabindex: '-1', 'aria-hidden': 'true', style: { '--r': view.w / view.h }, onclick: () => does.open(s.id) }, img)
    // The picture before it stays until this one can be painted: an empty frame would flash.
    const before = card.querySelector<HTMLElement>('.map-pic')
    if (before) {
      before.inert = true
      void img.decode().catch(() => {}).then(() => before.isConnected && s.id === shown && before.replaceWith(pic))
    }
    shown = s.id
    card.replaceChildren(
      before ?? pic,
      h('header', {},
        h('div', { class: 'map-title' }, h('h2', { tabindex: '-1' }, s.title), h('p', {}, areaDot(ctx, s.area), h('span', {}, s.group ? `${name} › ${s.group}` : name))),
        twins.length > 1 && h('div', { class: 'map-twins', role: 'group', 'aria-label': 'Device' }, ...twins.map((t) =>
          iconButton(ctx.atlas.devices[t.device].label, KIND_ICON[ctx.kind(t.device)], () => does.show(t.id), { pressed: t.id === s.id, size: 13 }))),
        iconButton('Close', 'x', () => does.close(), { key: 'Esc', size: 13 })),
      ...(wrong ? [h('p', { class: 'map-wrong' }, icon('triangleAlert', 12), wrong)] : []),
      h('button', { class: 'btn btn--primary map-open', type: 'button', onclick: () => does.open(s.id) }, icon('expand', 13), 'Open large', h('kbd', {}, 'Enter')),
      h('div', { class: 'map-ways' }, ...[
        ...(outs.length || !hidden ? ways('Leads to', outs, NUMBERED, 'Nowhere else') : ways('Leads to', [], 0, 'Only where the menu leads')),
        hidden && h('button', { class: 'link map-more', type: 'button', onclick: () => {
          does.layer('menu', true)
          card.querySelector<HTMLElement>('h2')!.focus()
        } }, `${menuLinks} more through the menu`),
        ...(ins.length ? ways('Reached from', ins, FIRST, '') : []),
      ].filter((x) => x !== false)))
    card.scrollTop = 0
  }

  return {
    parts: [
      h('div', { class: 'map-top' }, h('div', { class: 'map-tools' }, field, devices?.el, pages?.el), hosted && hint),
      card, tip,
      h('div', { class: 'map-foot' }, jump, layers, !hosted && hint, h('div', { class: 'map-near' }, overview, zoom)), list,
    ],
    small,

    /** Another plan: its areas, and how many ways of each kind there are. */
    plan(to: Region[], counts: Record<WayKind, number>, screens: number) {
      regions = to
      at = undefined
      list.replaceChildren(area(null, h('i', { class: 'dot is-all' }), 'All areas', screens), ...to.map((r) => area(r.id, areaDot(ctx, r.id), r.name, r.count)))
      for (const id of ['walked', 'links', 'menu'] as const) {
        const { b, n } = chips.get(id)!
        n.textContent = String(counts[id])
        b.hidden = !counts[id]
      }
    },

    /** null: nothing is compared. */
    changed(n: number | null) {
      const c = chips.get('changed')!
      c.b.hidden = n === null
      c.n.textContent = String(n ?? '')
    },

    layers(on: Layers) {
      for (const [id, { b }] of chips) b.setAttribute('aria-pressed', String(on[id]))
    },

    where(id: string | null) {
      if (id === at) return
      at = id
      here.textContent = regions.find((r) => r.id === id)?.name ?? 'All areas'
      hereDot.classList.toggle('is-all', !id)
      if (id) hereDot.style.setProperty('--hue', String(ctx.hue(id)))
      for (const b of list.querySelectorAll<HTMLElement>('[data-area]')) {
        if (b.dataset.area === (id ?? '')) b.setAttribute('aria-current', 'true')
        else b.removeAttribute('aria-current')
      }
    },

    /** `close`: how large a page is, 1 as in the browser; null when all of the map is seen. */
    zoomed(close: number | null, isNear: boolean) {
      const text = close === null ? 'Fit' : `${Math.max(1, Math.round(close * 100))}%`
      if (percent.textContent !== text) percent.textContent = text
      if (overview.classList.contains('is-on') === isNear) return
      overview.classList.toggle('is-on', isNear)
      card.classList.toggle('is-short', isNear)
    },

    update() {
      devices?.update()
      pages?.update()
    },

    /** Somebody has chosen a screen: they know how, and will not be told again. */
    known() {
      if (hint.hidden) return
      hint.hidden = true
      try {
        localStorage.setItem(HINT, '1')
      } catch {
        // No storage in this page: it comes once more next time.
      }
    },

    /** The name of the screen under the pointer; `x`, `y`: the middle of its upper edge, `low`: its lower one. */
    tip(s: Screen | null, w: Ways | null, x = 0, y = 0, low = 0, top = 0) {
      if (!s) {
        tip.hidden = true
        tipped = null
        return
      }
      if (tipped !== s.id) {
        tipped = s.id
        const says = [w?.outs.length && `leads to ${w.outs.length}`, w?.ins.length && `reached from ${w.ins.length}`].filter(Boolean).join(', ')
        tip.replaceChildren(h('b', {}, s.title), icon(KIND_ICON[ctx.kind(s.device)], 12), h('span', {}, says))
        tip.hidden = false
      }
      const wide = tip.offsetWidth
      const above = y - 36 >= top
      tip.style.transform = `translate(${Math.round(Math.max(8, Math.min(tip.parentElement!.clientWidth - wide - 8, x - wide / 2)))}px, ${Math.round(above ? y - 36 : low + 10)}px)`
    },

    /** On the left when the screens it speaks of are at the right. */
    side(left: boolean) {
      card.classList.toggle('is-left', left)
    },
    isLeft: () => card.classList.contains('is-left'),

    place(id: string | null, w: Ways | null, menuLinks: number, twins: readonly Screen[]) {
      const s = ctx.screen(id)
      card.hidden = !s
      const saying = s && w ? [s.id, menuLinks, ...twins.map((t) => t.id), '>', ...w.outs.map((e) => e.to), '<', ...w.ins.map((e) => e.from)].join('\n') : ''
      if (saying === said) return
      said = saying
      // The row that was pressed is gone with the old card; its heading is where reading goes on.
      const held = card.contains(document.activeElement)
      if (!s || !w) return card.replaceChildren()
      build(s, w, menuLinks, twins)
      if (held) card.querySelector('h2')!.focus()
    },
  }
}

function known(): boolean {
  try {
    return localStorage.getItem(HINT) !== null
  } catch {
    return false
  }
}
