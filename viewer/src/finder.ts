/** The search: a panel over the field it was opened from. What it finds lights up on the map while it is typed. */
import { areaDot } from './controls'
import type { Ctx, Screen } from './ctx'
import { KIND_ICON } from './device'
import { h } from './dom'
import './finder.css'
import type { Hit } from './find'
import { icon } from './icons'
import { briefly } from './views/logic'
import { thumb } from './views/parts'

const MOST = 9

/** A screen that was found, on all devices it was found on. */
interface Row { hit: Hit; on: Screen[] }

/** `stage`: what the panel lies in. */
export function finder(ctx: Ctx, stage: HTMLElement) {
  const input = h('input', {
    type: 'text', placeholder: 'A screen, a button, an address', 'aria-label': 'Find a screen or button', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'go',
    role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'find-list', 'aria-autocomplete': 'list',
    oninput: () => ctx.go({ q: input.value }),
  })
  const list = h('div', { class: 'find-list', id: 'find-list', role: 'listbox', 'aria-label': 'Found' })
  const foot = h('div', { class: 'find-foot' })
  const said = h('p', { class: 'unseen', role: 'status' })
  const panel = h('div', { class: 'find panel', role: 'search', hidden: true },
    h('label', { class: 'find-in' }, icon('search', 15), input, h('kbd', {}, 'Esc')), list, foot, said)
  stage.append(panel)

  let rows: Row[] = []
  let at = 0
  let from: Element | null = null
  /** What had the keyboard before it was opened by a key. */
  let last: Element | null = null
  /** What the list was built from: more than the text decides, and every change of state asks. */
  let built = ''

  /** One row for each screen; its devices stand at the end of it. */
  function group(hits: readonly Hit[]): Row[] {
    const out = new Map<string, Row>()
    const device = ctx.state.device ?? ctx.screen(ctx.state.at)?.device
    for (const hit of hits) {
      const row = out.get(hit.screen.screen)
      if (!row) out.set(hit.screen.screen, { hit, on: [hit.screen] })
      else {
        row.on.push(hit.screen)
        // The device one is looking at stands for the others, unless it was only found by a button.
        if (hit.screen.device === device && hit.rank <= row.hit.rank) row.hit = hit
      }
    }
    return [...out.values()]
  }

  function search() {
    const { q, device } = ctx.state
    const key = JSON.stringify([q, device])
    if (key === built) return
    built = key
    const all = ctx.hits(q)
    const here = all?.filter((x) => !device || x.screen.device === device) ?? []
    const found = group(here)
    rows = found.slice(0, MOST)
    at = 0
    list.replaceChildren(...rows.map(row))
    list.hidden = !rows.length
    input.setAttribute('aria-expanded', String(rows.length > 0))
    const elsewhere = all && device ? group(all).length - found.length : 0
    const says = !all ? '' : !found.length ? `Nothing here is called “${q.trim()}”` : `${found.length} ${found.length === 1 ? 'screen' : 'screens'}${ctx.state.view === 'map' ? ', lit on the map' : ''}`
    foot.replaceChildren(
      ...(all ? [h('span', {}, says)] : [h('span', {}, 'By name, path, heading, or the words on a button')]),
      ...(elsewhere > 0 ? [h('button', { class: 'link', type: 'button', onclick: () => (ctx.go({ device: null }), input.focus()) }, `${elsewhere} more on other devices`)] : []),
      ...(rows.length ? [h('span', { class: 'find-keys' }, h('kbd', {}, 'Enter'), ctx.state.view === 'map' ? 'show' : 'open', ...(ctx.state.view === 'map' ? [h('kbd', {}, 'Shift Enter'), 'large'] : []))] : []))
    said.textContent = says
    mark()
  }

  function row({ hit: { screen: s, edge }, on }: Row, i: number) {
    const area = ctx.atlas.areas.find((a) => a.id === s.area)?.name ?? s.area
    const label = briefly(edge?.label)
    return h('div', {
      class: 'item find-row', role: 'option', id: `find-${i}`, onclick: (e: MouseEvent) => take(i, e.shiftKey),
      // Only when the pointer moves: a list that grows under it is no choice.
      onpointermove: () => at !== i && ((at = i), mark()),
    },
      h('span', { class: `find-pic is-${ctx.kind(s.device)}` }, thumb(ctx, s)),
      h('span', { class: 'find-text' }, h('b', {}, s.title),
        h('span', {}, areaDot(ctx, s.area), h('span', {}, label ? `Button “${label}”` : `${area} › ${s.group}`))),
      h('span', { class: 'find-on' }, ...on.map((x) => {
        const d = ctx.devices.find((d) => d.id === x.device)!
        return h('span', { role: 'img', 'aria-label': d.label }, icon(KIND_ICON[d.kind], 13))
      })))
  }

  function mark() {
    ;[...list.children].forEach((r, i) => {
      r.setAttribute('aria-selected', String(i === at))
      if (i === at) r.scrollIntoView({ block: 'nearest' })
    })
    if (rows.length) input.setAttribute('aria-activedescendant', `find-${at}`)
    else input.removeAttribute('aria-activedescendant')
  }

  /** Over the field it came from, on the same side of the stage. */
  function place() {
    const s = stage.getBoundingClientRect()
    const f = (from?.isConnected ? from : stage.ownerDocument.querySelector('[data-find]'))?.getBoundingClientRect()
    const wide = panel.offsetWidth
    const above = !f || f.bottom <= s.top
    const right = f && f.left + f.width / 2 > s.left + s.width / 2
    const x = !f ? 12 : right ? f.right - s.left - wide : f.left - s.left
    panel.classList.toggle('is-right', !!right)
    panel.style.left = `${Math.max(8, Math.min(s.width - wide - 8, x))}px`
    panel.style.top = `${above || !f ? 8 : Math.max(8, f.top - s.top)}px`
  }

  function open(by?: Element) {
    from = by ?? null
    if (panel.hidden) {
      last = document.activeElement
      panel.hidden = false
      input.value = ctx.state.q
      built = ''
      search()
      place()
    }
    input.focus()
    input.select()
  }

  function shut(back = true) {
    if (panel.hidden) return
    const held = panel.contains(document.activeElement)
    panel.hidden = true
    if (ctx.state.q) ctx.go({ q: '' })
    const to = from?.isConnected ? from : last
    if (back && held && to instanceof HTMLElement && to.isConnected && to !== document.body) to.focus({ preventScroll: true })
    else if (held) (document.activeElement as HTMLElement).blur()
  }

  /** On the map the screen is shown where it lies, elsewhere it opens. */
  function take(i: number, large: boolean) {
    const id = rows[i]?.hit.screen.id
    if (!id) return
    shut(false)
    if (large || ctx.state.view !== 'map') ctx.open(id)
    else ctx.go({ at: id })
  }

  // Keeps the focus in the field, or the list would be gone before the press arrives.
  list.addEventListener('pointerdown', (e) => e.preventDefault())
  panel.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (e.key === 'Escape') shut()
    else if (by && rows.length) {
      at = (at + by + rows.length) % rows.length
      mark()
    } else if (e.key === 'Enter' && e.target === input) e.repeat || take(at, e.shiftKey)
    else return
    e.preventDefault()
  })
  addEventListener('pointerdown', (e) => {
    if (!panel.hidden && e.target instanceof Node && !panel.contains(e.target)) shut(false)
  }, true)
  panel.addEventListener('focusout', (e) => e.relatedTarget instanceof Node && !panel.contains(e.relatedTarget) && shut(false))
  new ResizeObserver(() => panel.hidden || place()).observe(stage)

  return {
    open,
    /** After every change of state. An address with a search in it opens the panel. */
    update() {
      const { q } = ctx.state
      if (panel.hidden) return void (q && open())
      if (input.value !== q) input.value = q
      search()
    },
  }
}
