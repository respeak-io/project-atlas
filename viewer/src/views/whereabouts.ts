/** The map, small, at the end of the strip: where the large screen lies on it, and the way there. */
import type { Ctx } from '../ctx'
import { h } from '../dom'
import { layOut } from '../map/layout'
import { mini } from '../map/mini'
import { tints } from '../map/tints'
import { onTheme } from '../theme'

/** `room`: as large as the map would be, so that this one looks like it. */
export function whereabouts(ctx: Ctx, room: () => { w: number; h: number }, open: () => void, signal: AbortSignal) {
  const map = mini(132, 70)
  const el = h('button', { class: 'strip-map', type: 'button', 'aria-label': 'Where this is on the map', 'data-tip': 'Where this is on the map', 'data-key': 'Space', onclick: open }, map.el)
  let at: string | null = null
  let laid: string | null = null
  let timer = 0

  function lay() {
    if (!el.isConnected) return
    laid = String(ctx.state.device)
    map.set(layOut(ctx.atlas, ctx.state.device, room()), tints(el, ctx))
    map.show(null, at)
  }
  onTheme(lay, signal)
  signal.addEventListener('abort', () => clearTimeout(timer))
  return {
    el,
    show(id: string) {
      at = id
      if (laid === String(ctx.state.device)) return map.show(null, id)
      // Working out the map takes a moment, and the picture comes first.
      clearTimeout(timer)
      timer = window.setTimeout(lay, laid === null ? 60 : 0)
    },
  }
}
