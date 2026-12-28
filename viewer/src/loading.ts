/** Before the atlas is there, and when it cannot be. */
import { button, type Nothing, nothing } from './controls'
import { h } from './dom'
import { hosted } from './host'
import './loading.css'

/** The outline of the view the address names. It comes late, so that a fast one does not flicker. */
export function skeleton(hash: string): HTMLElement {
  const view = /^#(screens|stories|changes)\b/.exec(hash)?.[1] ?? 'map'
  const block = (name: string, i: number) => h('i', { class: `skel is-${name}`, style: { '--i': i } })
  const parts = { map: ['a', 'b', 'c', 'd', 'e', 'f'], screens: ['head', 'left', 'pic', 'right', 'strip'], stories: ['list', 'pic', 'pic', 'pic'], changes: ['list', 'pic', 'pic'] }[view]!
  return h('div', { class: 'load', role: 'status', 'aria-label': 'The atlas is being read' },
    !hosted && h('div', { class: 'bar' }, h('i', { class: 'skel', style: { width: '84px', height: '14px' } }), h('i', { class: 'skel', style: { width: '300px', height: '28px' } })),
    h('div', { class: `load-in is-${view}` }, ...parts.map(block)))
}

/** Why there is nothing to see, as far as anybody can tell. */
export interface Trouble extends Pick<Nothing, 'title' | 'text' | 'code'> {
  /** Reading it again may help. */
  again: boolean
}

export const trouble = (t: Trouble): HTMLElement =>
  h('main', { class: 'trouble' }, nothing({ icon: 'triangleAlert', wrong: true, ...t, actions: t.again ? [button('Read again', () => location.reload(), { icon: 'refreshCw' })] : [] }))
