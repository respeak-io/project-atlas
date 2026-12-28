/** One large screen or all of them on a sheet: two views to the shell, one place with a switch to the reader. */
import { segmented } from '../controls'
import type { Ctx } from '../ctx'
import { h } from '../dom'

type Arrangement = 'one' | 'sheet'
/** The one in front. The next one is built before it goes, so its thumb can start where this one's was. */
let front: { is: Arrangement } | null = null

export function arrangement(ctx: Ctx, is: Arrangement, choose: (to: Arrangement) => void) {
  const seg = segmented<Arrangement>('Arrangement', [
    { id: 'one', name: 'One', icon: 'image', tip: 'One screen, large', key: 'G' },
    { id: 'sheet', name: 'Sheet', icon: 'layoutGrid', tip: 'All screens at a glance', key: 'G' },
  ], (to) => to !== is && choose(to))
  const me = { is }
  return {
    el: h('div', { class: 'arrange', 'data-screens': ctx.atlas.screens.length }, seg.el),
    /** Once it is in the page. */
    arrive() {
      if (front && front.is !== is) seg.set(front.is)
      front = me
      seg.set(is)
    },
    leave() {
      if (front === me) front = null
    },
  }
}
