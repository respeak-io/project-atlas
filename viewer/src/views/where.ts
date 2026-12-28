/** A small map that says where on the large one some screens lie: a shape to recognise, nothing to read. */
import type { Ctx } from '../ctx'
import { h } from '../dom'
import { type Layout, layOut } from '../map/layout'
import { theme } from '../theme'

interface Shown { w: number; device: string | null; marked: ReadonlySet<string>; at: string | null }

/** What the large one is laid out in: the small one shall be the same shape, not the best use of its few pixels. */
const WINDOW = 1600

/** `high`: always as high as this, and as wide as `draw` is told. */
export function where(ctx: Ctx, high: number) {
  const el = h('canvas', { class: 'where', 'aria-hidden': 'true' })
  let l: Layout | null = null
  let made = ''

  function draw({ w, device, marked, at }: Shown) {
    const what = `${w} ${device}`
    if (!l || what !== made) l = layOut(ctx.atlas, device, { w: WINDOW, h: (WINDOW * high) / w })
    made = what
    const k = Math.min(w / l.w, high / l.h)
    const d = devicePixelRatio || 1
    Object.assign(el, { width: w * d, height: high * d })
    Object.assign(el.style, { width: `${w}px`, height: `${high}px` })
    const g = el.getContext('2d')!
    g.scale(d, d)
    const own = getComputedStyle(el)
    const dark = theme() === 'dark'
    const box = (x: number, y: number, bw: number, bh: number, r: number) => (g.beginPath(), g.roundRect(x, y, bw, bh, r))
    for (const r of l.regions) {
      g.fillStyle = `oklch(${dark ? '0.28 0.03' : '0.9 0.028'} ${ctx.hue(r.id)})`
      box(r.x * k, r.y * k, r.w * k, r.h * k, 2.5)
      g.fill()
    }
    g.globalAlpha = dark ? 0.32 : 0.4
    for (const c of l.cards) {
      g.fillStyle = `oklch(${dark ? '0.72 0.1' : '0.62 0.12'} ${ctx.hue(c.s.area)})`
      g.fillRect(c.x * k, c.y * k, Math.max(1, c.w * k - 0.5), Math.max(1.5, c.h * k))
    }
    g.globalAlpha = 1
    const spot = (id: string) => {
      const c = l!.byId.get(id)
      if (!c) return null
      const [bw, bh] = [Math.max(3.5, c.w * k + 1), Math.max(3.5, c.h * k + 1)]
      return { x: Math.min(w - bw, c.x * k - 0.5), y: Math.min(high - bh, c.y * k - 0.5), w: bw, h: bh }
    }
    g.fillStyle = own.getPropertyValue('--mark')
    for (const id of marked) {
      const c = spot(id)
      if (c) (box(c.x, c.y, c.w, c.h, 1), g.fill())
    }
    const c = at ? spot(at) : null
    if (!c) return
    g.fillStyle = g.strokeStyle = own.getPropertyValue('--route')
    box(c.x, c.y, c.w, c.h, 1)
    g.fill()
    g.lineWidth = 1.5
    box(Math.max(1, c.x - 3), Math.max(1, c.y - 3), Math.min(w - 1, c.x + c.w + 3) - Math.max(1, c.x - 3), Math.min(high - 1, c.y + c.h + 3) - Math.max(1, c.y - 3), 3)
    g.stroke()
  }
  return { el, draw }
}
