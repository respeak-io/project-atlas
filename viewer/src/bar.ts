/** The bar above everything, only for a viewer that stands alone: a host has a place of its own for this. */
import { deviceSwitch, findField, iconButton, pagesSwitch, segmented } from './controls'
import { type Ctx, digitsAreDoors, placeOf, type ViewName } from './ctx'
import { h } from './dom'
import type { Icon } from './icons'
import { switchTheme, theme } from './theme'
import { icon } from './icons'
import { copy } from './views/parts'

export const VIEW: Record<ViewName, { name: string; icon: Icon; key: string }> = {
  map: { name: 'Map', icon: 'map', key: '1' },
  screens: { name: 'Screens', icon: 'gallery', key: '2' },
  stories: { name: 'Stories', icon: 'route', key: '3' },
  changes: { name: 'Changes', icon: 'compare', key: '4' },
}

/** What stands behind the names of the views; null for no number. */
export const countOf = (ctx: Ctx, v: ViewName): number | null => (v === 'stories' ? ctx.atlas.stories.length : v === 'changes' ? ctx.changed() : null)

export function bar(ctx: Ctx) {
  const { atlas } = ctx
  const names = Object.keys(VIEW) as ViewName[]
  const views = segmented('Views', names.map((id) => ({ id, name: VIEW[id].name, icon: VIEW[id].icon, tip: VIEW[id].name })), (view) => ctx.go({ view }), { nav: true })
  const devices = deviceSwitch(ctx)
  const pages = pagesSwitch(ctx)
  const day = new Date(atlas.capturedAt)
  const from = [atlas.branch, atlas.commit?.slice(0, 9)].filter(Boolean).join(', ')

  const said = h('span', { class: 'unseen', role: 'status' })
  let back = 0
  const link = iconButton('Copy a link to this place', 'link', async () => {
    const ok = await copy(ctx.link())
    link.replaceChildren(icon(ok ? 'check' : 'triangleAlert', 15))
    said.textContent = ok ? 'Link copied' : 'The link could not be copied'
    clearTimeout(back)
    back = window.setTimeout(() => (link.replaceChildren(icon('link', 15)), (said.textContent = '')), 1600)
  })
  const light = iconButton('', 'moon', () => (switchTheme(), dress()))
  const dress = () => {
    const name = theme() === 'dark' ? 'Light colours' : 'Dark colours'
    light.replaceChildren(icon(theme() === 'dark' ? 'sun' : 'moon', 15))
    light.setAttribute('aria-label', name)
    light.dataset.tip = name
  }
  dress()

  const el = h('header', { class: 'bar' },
    h('strong', { class: 'product', title: null }, atlas.product), views.el, devices.el, pages.el, h('span', { class: 'bar-gap' }), findField(ctx),
    h('div', { class: 'bar-end' },
      h('time', { class: 'taken', datetime: atlas.capturedAt, 'data-tip': `Captured ${day.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${from ? `, ${from}` : ''}` }, day.toLocaleDateString(undefined, { dateStyle: 'medium' })),
      link, light, said))

  const count = () => {
    for (const v of names) views.count(v, countOf(ctx, v), v === 'changes' && !!countOf(ctx, v))
  }
  ctx.compared?.onChange(count)
  /** Their tips name the digits only where these lead to the views. */
  const digits = () => {
    for (const b of views.el.querySelectorAll('button')) {
      if (digitsAreDoors(ctx.state)) delete b.dataset.key
      else b.dataset.key = VIEW[b.dataset.id as ViewName].key
    }
  }
  digits()
  ctx.onAddress(digits)
  return {
    el,
    update() {
      count()
      views.set(ctx.state.view)
      devices.update()
      // One large screen has a switch of its own.
      const place = placeOf(ctx.state)
      if (devices.el) devices.el.hidden = place === 'one'
      pages.update()
      if (pages.el) pages.el.hidden = place !== 'map' && place !== 'sheet'
    },
  }
}
