/** The frame around the views: the bar, the search, which view is in front, and a picture's way from one to the next. */
import { VIEWS } from './address'
import { bar } from './bar'
import { iconButton, nothing } from './controls'
import { type Ctx, digitsAreDoors, type Mount, type Place, placeOf, type Screen, type Seen, type State, type View } from './ctx'
import { h } from './dom'
import { finder } from './finder'
import { hosted } from './host'
import { mountMap } from './map/map'
import { animate, calm, carry, MS } from './motion'
import { mountChanges } from './views/changes'
import { mountOne, mountSheet } from './views/screens'
import { mountStories } from './views/stories'

const MOUNT: Record<Place, Mount> = { map: mountMap, one: mountOne, sheet: mountSheet, stories: mountStories, changes: mountChanges }
const NAME: Record<Place, string> = { map: 'Map', one: 'One screen', sheet: 'All screens', stories: 'Stories', changes: 'Changes' }

/** The map says so itself, and the other views show what does not need a screen. */
const mountNone: Mount = (el) => {
  el.append(h('div', { class: 'nil' }, nothing({ icon: 'gallery', title: 'No screens yet', text: 'This capture has none.' })))
  return { update() {}, destroy() {} }
}
const EMPTY: Partial<Record<Place, Mount>> = { one: mountNone, sheet: mountNone }

/** For the browser's tab and its history. */
function titleOf(ctx: Ctx): string {
  const { atlas, state } = ctx
  const place = placeOf(state)
  const chosen = place === 'one' ? ctx.screen(state.at) : place === 'stories' ? atlas.stories.find((t) => t.id === state.story) : undefined
  return `${chosen?.title ?? NAME[place]}, ${atlas.product} atlas`
}

interface Front { place: Place; view: View; layer: HTMLElement }

export function shell(app: HTMLElement, ctx: Ctx) {
  const stage = h('main', { class: 'stage' })
  const top = hosted ? null : bar(ctx)
  // In a line of its own: what is shown instead stays whole.
  const missedId = h('b', { 'data-cut': true })
  const missedWhy = h('span')
  const missed = h('div', { class: 'missed', hidden: true }, h('p', { role: 'status' }, missedId, missedWhy),
    iconButton('Close', 'x', () => ((missed.hidden = true), front?.layer.focus({ preventScroll: true })), { size: 13 }))
  app.replaceChildren(...(top ? [top.el] : []), missed, stage)
  const find = finder(ctx, stage)
  ctx.find = find.open

  let front: Front | null = null
  /** Of the change from one view to the next: something else was asked for, jump to the end. */
  let going: AbortController | null = null
  /** The view behind the one in front, until that one covers it. */
  let leaving: Front | null = null
  ctx.settle = () => front?.view.settle?.()

  const paint = (prev: State | null) => {
    top?.update()
    missedId.textContent = missedId.dataset.tip = ctx.missed?.id ?? ''
    missedWhy.textContent = ctx.missed?.why ?? ''
    missed.hidden = !ctx.missed
    const to = placeOf(ctx.state)
    if (front?.place === to && prev) {
      // What is on its way may not be what is asked for any more.
      if (prev.at !== ctx.state.at) going?.abort()
      front.view.update(prev)
    } else swap(to, prev)
    find.update()
  }

  function swap(to: Place, prev: State | null) {
    going?.abort()
    // Now and not when its motion has ended: the view that comes may be the same one, and wants what this one keeps.
    if (leaving) drop(leaving)
    const old = front
    const { signal } = (going = new AbortController())
    const s = prev && (ctx.screen(ctx.state.at) ?? ctx.screen(prev.at))
    const start = (s && !calm() && old?.view.pictureOf?.(s.id)) || null
    const lost = !!old && [null, document.body].includes(document.activeElement as HTMLElement | null) || !!old?.layer.contains(document.activeElement)
    const layer = h('div', { class: 'layer', role: 'group', 'aria-label': NAME[to], tabindex: '-1' })
    stage.append(layer)
    const view = (ctx.atlas.screens.length ? MOUNT[to] : EMPTY[to] ?? MOUNT[to])(layer, ctx)
    const now = (front = { place: to, view, layer })
    if (!old) return
    leaving = old
    old.layer.inert = true
    // A view that has no place of its own for the keyboard: this says where one is now.
    if (lost && !layer.contains(document.activeElement)) layer.focus({ preventScroll: true })
    const end = s && start && view.pictureOf?.(s.id)
    void (end ? fly(old, now, s, start, end, signal) : animate(layer, [{ opacity: 0 }, { opacity: 1 }], { ms: MS.view, ease: 'linear', signal })).then(() => drop(old))
  }

  /** One screen that both views show: its picture goes from one place to the other while the new view comes up below it. */
  async function fly(old: Front, now: Front, s: Screen, from: Seen, to: Seen, signal: AbortSignal) {
    const back = () => front === now && now.view.without?.(null)
    now.view.without?.(s.id)
    now.layer.style.opacity = '0'
    await carry({
      from, to, small: ctx.url(s.thumb), full: ctx.url(s.shot), over: stage, signal,
      off() {
        now.layer.style.opacity = ''
        old.view.without?.(s.id)
        void animate(now.layer, [{ opacity: 0 }, { opacity: 0, offset: 0.1 }, { opacity: 1, offset: 0.75 }, { opacity: 1 }], { ms: MS.fly, ease: 'linear', signal })
      },
      landed: back,
    })
    // Also when it never took off.
    now.layer.style.opacity = ''
    back()
  }

  const gone = new WeakSet<View>()
  function drop({ view, layer }: Front) {
    if (gone.has(view)) return
    gone.add(view)
    if (leaving?.view === view) leaving = null
    view.destroy()
    layer.remove()
  }

  const name = () => (document.title = titleOf(ctx))
  ctx.onChange(paint)
  ctx.onAddress(name)
  paint(null)
  name()

  /** What the view in front had no use for. */
  return function key(e: KeyboardEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    const t = e.target instanceof Element ? e.target : null
    if (t?.closest('input:not([type=checkbox], [type=range]), textarea, select')) return
    const { state } = ctx
    const place = placeOf(state)
    const digit = '1234'.indexOf(e.key)
    // A held key does each of these once, and does not fall through to what the browser would do with it.
    if (e.key === 'Escape' && place !== 'map') e.repeat || ctx.close()
    else if (e.key === '/') find.open()
    else if (digit >= 0 && !e.shiftKey && !e.repeat && !digitsAreDoors(state)) ctx.go({ view: VIEWS[digit] })
    else if (e.key.toLowerCase() === 'g' && !e.repeat && state.view === 'screens') ctx.go({ sheet: !state.sheet })
    else if (e.key.toLowerCase() === 'f' && !e.repeat && (place === 'map' || place === 'sheet')) ctx.go({ full: !state.full })
    else if (e.key === ' ' && place === 'one' && !t?.closest('button, a, summary, [role=slider]')) e.repeat || ctx.go({ view: 'map' })
    else return
    e.preventDefault()
  }
}
