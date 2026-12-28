/** All screens in a row below the large one, with where it lies on the map at the end. */
import type { Ctx, Screen } from '../ctx'
import { areaName, thumb } from './parts'
import { h } from '../dom'
import { icon } from '../icons'
import { calm } from '../motion'
import { shownOn, type Stop } from './walk'

export interface Turn { go(s: Screen): void; step(by: number): void }

export function strip(ctx: Ctx, { go, step }: Turn, end: HTMLElement) {
  const film = h('div', { class: 'film', role: 'group', 'aria-label': 'All screens in their order' })
  const arrow = (by: number, name: string, key: string) => h('button', { class: 'strip-step', type: 'button', 'aria-label': name, 'data-tip': name, 'data-key': key, onclick: () => step(by) }, icon(by < 0 ? 'chevronLeft' : 'chevronRight', 20))
  const back = arrow(-1, 'Previous screen', '←')
  const next = arrow(1, 'Next screen', '→')
  const el = h('footer', { class: 'strip' }, back, film, next, end)
  let filled = ''
  let marked: HTMLElement | null = null
  const frames = new Map<string, HTMLElement>()
  // A wheel that only goes up and down should move it too.
  film.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) >= Math.abs(e.deltaY) || e.ctrlKey) return
    e.preventDefault()
    film.scrollLeft += e.deltaY
  }, { passive: false })

  function fill(stops: readonly Stop[], device: string) {
    frames.clear()
    const groups: { area: string; name: string; first: boolean; stops: Stop[] }[] = []
    for (const s of stops) {
      const last = groups.at(-1)
      if (last?.area === s.area && last.name === s.group) last.stops.push(s)
      else groups.push({ area: s.area, name: s.group, first: last?.area !== s.area, stops: [s] })
    }
    film.replaceChildren(...groups.map((g) => h('div', { class: `film-group${g.first ? ' is-first' : ''}`, style: { '--hue': ctx.hue(g.area) } },
      h('span', { class: 'film-name' }, g.first && h('b', {}, areaName(ctx, g.area)), g.name),
      h('div', { class: 'film-row' }, ...g.stops.map((stop) => {
        const s = shownOn(stop, device)
        const b = h('button', { class: `film-one is-${ctx.kind(s.device)}`, type: 'button', tabindex: '-1', 'aria-label': s.title, 'data-tip': s.title, onclick: () => go(s) }, thumb(ctx, s))
        frames.set(stop.key, b)
        return b
      })))))
  }

  return {
    el,
    /** `jump`: without the way there. */
    update(stops: readonly Stop[], stop: Stop, device: string, ends: [boolean, boolean], jump: boolean) {
      const what = `${device}|${ctx.state.device}`
      const anew = what !== filled
      if (anew) fill(stops, device)
      filled = what
      back.disabled = ends[0]
      next.disabled = ends[1]
      marked?.removeAttribute('aria-current')
      marked?.setAttribute('tabindex', '-1')
      marked = frames.get(stop.key) ?? null
      if (!marked) return
      marked.setAttribute('aria-current', 'true')
      marked.setAttribute('tabindex', '0')
      film.scrollTo({ left: marked.offsetLeft + marked.offsetWidth / 2 - film.clientWidth / 2, behavior: jump || anew || calm() ? 'instant' : 'smooth' })
    },
  }
}
