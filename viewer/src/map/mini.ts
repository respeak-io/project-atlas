/** The whole atlas, small: the areas in their colours, a tick for every screen, and the part that is in view. */
import type { Rect } from '../ctx'
import { h } from '../dom'
import type { Layout } from './layout'
import type { Tints } from './tints'

export interface Mini {
  el: HTMLCanvasElement
  /** Another plan or other colours: everything is painted anew. */
  set(l: Layout, tint: Tints): void
  /** The part in view and the screen that is chosen; paints only when one of them is another. */
  show(view: Rect | null, at: string | null): void
}

/** `to`: somebody presses or drags on it; a point of the layout. `wide`, `high`: the most it may take. */
export function mini(wide: number, high: number, to?: (x: number, y: number) => void): Mini {
  const el = h('canvas', { class: 'map-mini', 'aria-hidden': 'true' })
  const back = document.createElement('canvas')
  let l: Layout | null = null
  let tint: Tints
  let k = 1
  let shown = ''
  if (to) {
    const point = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      to((e.clientX - r.left) / k, (e.clientY - r.top) / k)
    }
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId)
      point(e)
    })
    el.addEventListener('pointermove', (e) => el.hasPointerCapture(e.pointerId) && point(e))
  }
  const box = (g: CanvasRenderingContext2D, r: Rect, round: number) => {
    g.beginPath()
    g.roundRect(r.x * k, r.y * k, r.w * k, r.h * k, round)
  }
  const ground = (dpr: number) => {
    const g = back.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    for (const r of l!.regions) {
      g.fillStyle = tint.area(r.id, 'edge')
      box(g, r, 2)
      g.fill()
    }
    g.globalAlpha = 0.8
    for (const c of l!.cards) {
      g.fillStyle = tint.area(c.cell.group.region.id, 'dot')
      g.fillRect(c.x * k, c.y * k, Math.max(1, c.w * k - 0.6), Math.max(1.5, c.h * k))
    }
    g.globalAlpha = 1
  }
  return {
    el,
    set(to, colours) {
      l = to
      tint = colours
      shown = ''
    },
    show(view, at) {
      if (!l) return
      const dpr = devicePixelRatio || 1
      const key = [dpr, at, ...(view ? [view.x, view.y, view.w, view.h].map((v) => Math.round(v * k * 4)) : [])].join()
      if (key === shown) return
      const fresh = !shown
      shown = key
      k = Math.min(wide / l.w, high / l.h)
      const [w, high_] = [Math.round(l.w * k), Math.round(l.h * k)]
      if (fresh || el.width !== Math.round(w * dpr)) {
        for (const c of [el, back]) [c.width, c.height] = [Math.round(w * dpr), Math.round(high_ * dpr)]
        Object.assign(el.style, { width: `${w}px`, height: `${high_}px` })
        ground(dpr)
      }
      const g = el.getContext('2d')!
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.clearRect(0, 0, el.width, el.height)
      g.drawImage(back, 0, 0)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      const c = at ? l.byId.get(at) : null
      if (c) {
        g.fillStyle = tint.of.route
        g.fillRect(c.x * k - 0.5, c.y * k - 0.5, Math.max(3, c.w * k + 1), Math.max(4, c.h * k + 1))
      }
      if (!view) return
      const [x, y] = [Math.max(view.x * k, 0.75), Math.max(view.y * k, 0.75)]
      const [r, b] = [Math.min((view.x + view.w) * k, w - 0.75), Math.min((view.y + view.h) * k, high_ - 0.75)]
      g.strokeStyle = tint.of.ink
      g.lineWidth = 1.5
      g.beginPath()
      g.roundRect(x, y, Math.max(3, r - x), Math.max(3, b - y), 2.5)
      g.stroke()
    },
  }
}
