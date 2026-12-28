/** The doors on a picture: everything that can be pressed there, where it leads, and what is said about it. */
import type { Ctx, Edge, Screen } from '../ctx'
import { h } from '../dom'
import { icon } from '../icons'
import { briefly, type Door, doorsOf, LIKE, pageOf } from './logic'
import { areaName, thumb } from './parts'

export interface Asks {
  follow(id: string): void
  /** Lights everything about the way to this screen, or with `came` the way here from it; null: nothing any more. */
  light(id: string | null, came?: boolean): void
  /** The key that follows this way, if it has one. */
  key(id: string): string | null
  /** Whether this way stands in a list beside the picture, where one can read about it. */
  listed(id: string): boolean
}

const doorsAt = (ctx: Ctx, s: Screen): Promise<Door[]> =>
  ctx.spots(s.id).catch(() => []).then((spots) => doorsOf(s, spots, ctx.outOf(s.id), (id) => !!ctx.screen(id), (path) => ctx.atlas.screens.some((x) => x.device === s.device && pageOf(x.path) === path)))

const share = (v: number, of: number) => `${(v / of) * 100}%`

/** What is said about a door, at the door. One of each for the view. */
export function doorTips(root: HTMLElement) {
  const tip = h('div', { class: 'door-tip', hidden: true, 'aria-hidden': 'true' })
  /** Where an unknown button may lead, to choose from. */
  const pick = h('div', { class: 'door-tip door-pick', role: 'dialog', 'aria-label': 'Where it may lead', hidden: true })
  root.append(tip, pick)
  // A press must not take the focus first: losing it closes the choice.
  pick.addEventListener('pointerdown', (e) => e.preventDefault())
  pick.addEventListener('focusout', (e) => !(e.relatedTarget instanceof Node && pick.contains(e.relatedTarget)) && (pick.hidden = true))
  return {
    tip, pick,
    hide() {
      tip.hidden = pick.hidden = true
    },
    beside(el: HTMLElement, door: HTMLElement) {
      el.hidden = false
      const [o, at, box] = [root, door, el].map((x) => x.getBoundingClientRect())
      const below = at.bottom + 8 + box.height < o.bottom
      el.style.left = `${Math.max(8, Math.min(o.width - box.width - 8, at.left - o.left))}px`
      el.style.top = `${below ? at.bottom - o.top + 8 : Math.max(8, at.top - o.top - box.height - 8)}px`
    },
  }
}
export type DoorTips = ReturnType<typeof doorTips>

/** `own`: the ways a wire leaves from; the menu of every page is only outlined when it is pointed at. */
export function doorLayer(ctx: Ctx, s: Screen, own: readonly Edge[], tips: DoorTips, asks: Asks) {
  const el = h('div', { class: 'doors' })
  const mine = new Set(own.map((e) => e.to))
  const step = new Set(own.filter((e) => e.step).map((e) => e.to))

  // In the page and not over it: they are on their buttons in every frame of a scroll.
  el.append(...own.filter((e) => e.rect).map((e) => h('i', { class: `door-lead${e.step ? ' is-step' : ''}`, 'data-to': e.to, style: {
    left: share(Math.min(s.size.w, e.rect!.x + e.rect!.w), s.size.w), top: share(e.rect!.y + e.rect!.h / 2, s.size.h),
  } })))

  function door(d: Door): HTMLElement {
    // The only way the capture found from here is a fair guess, and is called one.
    const guess = d.maybe.length === 1
    const many = d.maybe.length > 1
    const to = ctx.screen(d.to ?? (guess ? d.maybe[0] : null))
    const name = briefly(d.label) || 'Without a label'
    const kind = d.to && !mine.has(d.to) ? 'menu' : d.kind
    const b = h('button', {
      class: `door is-${kind}${d.to && step.has(d.to) && d.kind === 'walked' ? ' is-step' : ''}`, type: 'button', 'data-to': d.to, 'data-gone': d.gone, 'aria-disabled': to || many ? null : 'true', 'aria-haspopup': many ? 'dialog' : null,
      'aria-label': !to ? `${name}. ${d.why}` : guess ? `${name}, may open ${to.title}. ${d.why}` : `${name}, opens ${to.title}${d.like ? `. ${LIKE}` : ''}`,
      style: { left: share(d.x, s.size.w), top: share(d.y, s.size.h), width: share(d.w, s.size.w), height: share(d.h, s.size.h), 'z-index': d.over },
      onclick: () => (to ? asks.follow(to.id) : many ? choose() : say()),
      onpointerenter: () => tips.pick.hidden && point(), onfocus: () => b.matches(':focus-visible') && point(),
      onpointerleave: leave, onblur: leave,
    })
    const point = () => {
      asks.light(d.to)
      if (!d.to || !asks.listed(d.to)) say()
    }
    function leave() {
      tips.tip.hidden = true
      asks.light(null)
    }
    const say = () => {
      const key = d.to && asks.key(d.to)
      tips.tip.replaceChildren(
        ...(to ? [h('span', { class: `door-pic is-${ctx.kind(to.device)}` }, thumb(ctx, to))] : []),
        h('span', { class: 'door-said' },
          to && h('span', { class: 'door-by' }, icon('arrowRight', 12), h('span', {}, name), key && h('kbd', {}, key)),
          h('b', {}, !to ? name : guess ? `Perhaps ${to.title}` : to.title),
          h('span', {}, !to || guess ? d.why : [areaName(ctx, to.area), to.group].filter(Boolean).join(' › ')),
          d.like && to && h('span', {}, LIKE), many && h('span', {}, `Press to see the ${d.maybe.length} screens it went to.`)))
      tips.beside(tips.tip, b)
    }
    const choose = () => {
      tips.tip.hidden = true
      tips.pick.replaceChildren(h('p', {}, d.why, ' It went to:'), ...d.maybe.map((id) => {
        const x = ctx.screen(id)!
        return h('button', { class: 'item', type: 'button', onclick: () => asks.follow(id) }, h('span', { class: `door-pic is-${ctx.kind(x.device)}` }, thumb(ctx, x)), h('span', {}, x.title))
      }))
      tips.beside(tips.pick, b)
      tips.pick.querySelector('button')?.focus()
      tips.pick.onkeydown = (e) => {
        if (e.key !== 'Escape') return
        // Closes the choice, not the screen.
        e.preventDefault()
        b.focus()
        tips.pick.hidden = true
      }
    }
    return b
  }

  const list = doorsAt(ctx, s).then((doors) => {
    el.append(...doors.map(door))
    return doors
  })
  return {
    el, list,
    /** Shows everything for a moment, also what is not known. */
    flash() {
      el.classList.remove('is-flash')
      void el.offsetWidth
      el.classList.add('is-flash')
    },
  }
}
export type DoorLayer = ReturnType<typeof doorLayer>
