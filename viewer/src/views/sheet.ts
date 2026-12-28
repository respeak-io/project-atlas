/** All screens at a glance, by area and group: what one looks for is found by its looks. */
import './sheet.css'
import { areaDot, deviceSwitch, findField, iconButton, pagesSwitch } from '../controls'
import { type Ctx, type Mount, placeOf, type Rect, type State } from '../ctx'
import { h } from '../dom'
import { hosted } from '../host'
import { animate, calm, MS } from '../motion'
import { arrangement } from './arrangement'
import { deviceName, freeKey, longThumb, plural, thumb, within } from './parts'
import { type Plan, planSheet, type Print } from './sheetplan'
import { resized, warm } from './small'
import { stopsOf } from './walk'

/** How high a picture is, by size. */
const SIZES = [{ name: 'Small', high: 116 }, { name: 'Medium', high: 176 }, { name: 'Large', high: 270 }]
const NARROW = 1000

/** Kept while something else is in front. */
const left = new WeakMap<Ctx, number>()
/** null until somebody chooses: then as large as all of them can be seen at once, and medium when they cannot. */
let chosen: number | null = null

const measure = document.createElement('canvas').getContext('2d')
const widthOf = (text: string, font: string) => {
  if (!measure) return text.length * 7
  measure.font = font
  return measure.measureText(text).width
}

export const mountSheet: Mount = (el, ctx) => {
  const off = new AbortController()
  const { signal } = off
  const arrange = arrangement(ctx, 'sheet', () => large())
  const devices = hosted ? deviceSwitch(ctx) : null
  const pages = hosted ? pagesSwitch(ctx) : null
  const place = h('div', { class: 'sheet-place' })
  const said = h('p', { class: 'unseen', role: 'status' })
  const land = h('div', { class: 'sheet-land' })
  const body = h('div', { class: 'sheet-body', tabindex: '-1' }, land)
  const line = h('i', { class: 'rail-line' })
  const bead = h('i', { class: 'rail-bead' })
  const rail = h('nav', { class: 'rail', 'aria-label': 'Areas' })
  const smaller = iconButton('Smaller pictures', 'minus', () => resize(-1), { key: '-', size: 13 })
  const larger = iconButton('Larger pictures', 'plus', () => resize(1), { key: '+', size: 13 })
  const sized = h('span', { class: 'sheet-size-name' })
  const root = h('section', { class: 'sheet', 'aria-label': 'All screens' },
    h('header', { class: 'sheet-bar' }, h('div', { class: 'sheet-left' }, arrange.el, devices?.el, pages?.el), place, h('div', { class: 'sheet-right' }, hosted && findField(ctx))),
    h('div', { class: 'sheet-main' }, body, rail, h('div', { class: 'sheet-size float', role: 'group', 'aria-label': 'Size of the pictures' }, smaller, sized, larger)), said)
  el.append(root)

  let plan: Plan = { territories: [], labels: [], cells: [], h: 0 }
  let prints: Print[] = []
  const buttons = new Map<string, HTMLElement>()
  let shown = ''
  let width = 0
  let size = 1

  // ---- laying it out ----

  function relay() {
    const { device, full } = ctx.state
    width = root.clientWidth
    if (!width) return
    const narrow = width < NARROW
    root.classList.toggle('is-narrow', narrow)
    root.classList.remove('is-short')
    const pad = getComputedStyle(body)
    const room = () => body.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight)
    const font = `600 11.5px ${getComputedStyle(root).fontFamily}`
    const stops = stopsOf(ctx.atlas, device)
    const at = (n: number, wide: number) => planSheet(stops, ctx.atlas.areas, ctx.atlas.devices, device,
      { width: wide, high: Math.min(SIZES[n].high * (narrow ? 0.8 : 1), wide / 1.7), name: (t) => widthOf(t, font), full })
    const fits = (p: Plan) => p.h < body.clientHeight - 40
    let wide = room()
    size = chosen ?? (fits(at(2, wide)) ? 2 : 1)
    plan = at(size, wide)
    // With all of them in sight there is nothing to lead to.
    if (fits(plan)) {
      root.classList.add('is-short')
      wide = room()
      plan = at(size, wide)
    }
    prints = plan.cells.flatMap((c) => c.prints)
    land.style.height = `${plan.h}px`
    if (shown !== `${device} ${full}`) build()
    shown = `${device} ${full}`
    put()
    sized.textContent = SIZES[size].name
    smaller.disabled = !size
    larger.disabled = size === SIZES.length - 1
    signs()
  }

  /** On whole pixels, or the picture is drawn between them. */
  const whole = (r: Rect): Rect => {
    const [x, y] = [Math.round(r.x), Math.round(r.y)]
    return { x, y, w: Math.round(r.x + r.w) - x, h: Math.round(r.y + r.h) - y }
  }
  const at = (x: HTMLElement, r: { x: number; y: number; w?: number; h?: number }) => {
    x.style.left = `${r.x}px`
    x.style.top = `${r.y}px`
    if (r.w !== undefined) x.style.width = `${r.w}px`
    if (r.h !== undefined) x.style.height = `${r.h}px`
  }

  let texts: HTMLElement[] = []
  let names: HTMLElement[] = []
  let heads: HTMLElement[] = []

  function build() {
    buttons.clear()
    names = plan.labels.map((l) => h('h3', { class: 'sheet-group' }, l.text))
    heads = plan.territories.map((t) => h('header', { class: 'sheet-area' }, h('h2', {}, areaDot(ctx, t.area.id), t.area.name), h('span', { class: 'n' }, String(t.count)), t.area.blurb && h('p', { class: 'quiet' }, t.area.blurb)))
    const kids: HTMLElement[] = []
    const label = [...names]
    const starts = new Set(plan.cells.map((c, i) => (i && plan.cells[i - 1].stop.group === c.stop.group && plan.cells[i - 1].stop.area === c.stop.area ? -1 : i)))
    texts = plan.cells.map((c) => h('div', { class: 'sheet-text' }, h('b', { 'data-tip': c.stop.on[0].title, 'data-cut': true }, c.stop.on[0].title), h('span', {}, c.prints[0].s.path)))
    let area = ''
    let n = 0
    plan.cells.forEach((c, i) => {
      // In the order they are read, so that it makes sense without being seen.
      if (c.stop.area !== area) kids.push(heads[n++])
      area = c.stop.area
      if (starts.has(i)) kids.push(label.shift()!)
      for (const { s } of c.prints) {
        const b = h('button', { class: `sheet-cell is-${ctx.kind(s.device)}`, type: 'button', tabindex: '-1', 'data-id': s.id, 'aria-label': `${s.title}, ${deviceName(ctx, s.device)}`, onclick: () => ctx.open(s.id) }, (ctx.state.full ? longThumb : thumb)(ctx, s))
        buttons.set(s.id, b)
        kids.push(b)
      }
      kids.push(texts[i])
    })
    land.replaceChildren(...kids)
    choose()
    find()
    warm(ctx, prints, ctx.state.full)
  }

  /** The pictures have another size: sharp ones for it. */
  function again() {
    for (const b of buttons.values()) resized(b.querySelector('img')!)
    warm(ctx, prints, ctx.state.full)
  }

  function put() {
    for (const p of prints) at(buttons.get(p.s.id)!, whole(p))
    plan.cells.forEach((c, i) => {
      // A single phone is narrower than most names: they get a second line instead of the path.
      texts[i].classList.toggle('is-narrow', c.w < 130)
      at(texts[i], { x: c.x, y: c.text, w: c.w })
    })
    plan.labels.forEach((l, i) => at(names[i], { x: l.x, y: l.y, w: l.w }))
    plan.territories.forEach((t, i) => at(heads[i], { x: 0, y: t.y }))
  }

  /** The areas beside it, where they lie on its height, as far as their names leave each other room. */
  function signs() {
    const high = rail.clientHeight - 24
    let last = -99
    const ys = plan.territories.map((t) => (last = Math.max(last + 21, (t.y / plan.h) * high)))
    // Pushed down too far at the foot, they close up from below.
    let next = high + 6
    for (let i = ys.length - 1; i >= 0; i--) next = ys[i] = Math.min(ys[i], next - 21)
    rail.replaceChildren(line, bead, ...plan.territories.map((t, i) => h('button', { type: 'button', 'data-area': t.area.id, 'data-tip': root.classList.contains('is-narrow') ? t.area.name : null, 'aria-label': `${t.area.name}, ${plural(t.count, 'screen')}`, style: { top: `${12 + ys[i]}px` }, onclick: () => scrollTo(t.y) },
      areaDot(ctx, t.area.id), h('span', { class: 'l' }, t.area.name), h('span', { class: 'n' }, String(t.count)))))
    where()
  }

  /** Pixels below the upper edge. An area that begins further down is not the one being looked at. */
  const BEGINS = 80
  let area = ''
  /** After every scroll: which area is in front, on the rail and in the head. */
  function where() {
    const top = body.scrollTop
    const track = rail.clientHeight - 24
    const all = Math.max(plan.h + 40, body.clientHeight)
    bead.style.transform = `translateY(${12 + (top / all) * track}px)`
    bead.style.height = `${Math.max(18, (body.clientHeight / all) * track)}px`
    // One answer for both: the last area that begins above this line.
    const here = plan.territories.findLast((t) => t.y <= top + BEGINS) ?? plan.territories[0]
    for (const b of rail.querySelectorAll('button')) {
      if (b.dataset.area === here?.area.id) b.setAttribute('aria-current', 'true')
      else b.removeAttribute('aria-current')
    }
    if (here && here.area.id !== area) place.replaceChildren(h('b', {}, areaDot(ctx, here.area.id), here.area.name), h('span', { class: 'n' }, plural(here.count, 'screen')))
    area = here?.area.id ?? ''
    // At the top its own heading says it.
    place.classList.toggle('is-in', !!here && top > 28)
  }

  const scrollTo = (top: number) => body.scrollTo({ top, behavior: calm() ? 'instant' : 'smooth' })

  // ---- another plan, the same place ----

  /** What stays where it is while everything around it gets another size. */
  function hold(): () => void {
    const top = body.scrollTop
    const c = plan.cells.find((x) => x.y + x.h * 0.5 > top)
    const marked = plan.cells.find((x) => x.prints.some((p) => p.s.id === ctx.state.at) && x.y + x.h > top && x.y < top + body.clientHeight)
    const it = marked ?? c
    if (!it || top < 4) return () => {}
    const from = it.y - top
    return () => {
      const to = plan.cells.find((x) => x.stop.key === it.stop.key) ?? plan.cells.find((x) => x.stop.area === it.stop.area)
      // Deep down in a long page that is short now: its beginning is what is left of it.
      if (to) body.scrollTop = to.y - (from < 0 && to.h < it.h ? 60 : from)
    }
  }

  function another(change: () => void) {
    const [top, was] = [body.scrollTop, new Map(prints.map((p) => [p.s.id, p]))]
    const keep = hold()
    change()
    relay()
    keep()
    where()
    if (calm()) return
    // Only what is seen before or after moves; the rest is already there.
    const now = body.scrollTop
    const seen = (r: Rect, t: number) => r.y + r.h > t && r.y < t + body.clientHeight
    for (const p of prints) {
      const old = was.get(p.s.id)
      const b = buttons.get(p.s.id)!
      if (!old) {
        if (seen(p, now)) void animate(b, [{ opacity: 0 }, { opacity: 1 }], { ms: MS.sort })
      } else if (seen(old, top) || seen(p, now)) {
        void animate(b, [{ transform: `translate(${old.x - p.x}px, ${old.y - top - (p.y - now)}px) scale(${old.w / p.w})` }, { transform: 'none' }], { ms: MS.sort })
      }
    }
    for (const x of [...texts, ...names, ...heads]) {
      const y = parseFloat(x.style.top)
      if (y > now - 60 && y < now + body.clientHeight) void animate(x, [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { ms: MS.sort })
    }
  }

  function resize(by: number) {
    const to = Math.max(0, Math.min(SIZES.length - 1, size + by))
    if (to === size) return
    another(() => (chosen = to))
    again()
    said.textContent = `${SIZES[size].name} pictures`
  }

  // ---- what is marked, and found ----

  /** What a search does not find steps back, as on the map. */
  function find() {
    const hits = ctx.hits(ctx.state.q)
    const ids = hits && new Set(hits.map((x) => x.screen.id))
    for (const [id, b] of buttons) b.classList.toggle('is-off', !!ids && !ids.has(id))
    plan.cells.forEach((c, i) => texts[i].classList.toggle('is-off', !!ids && !c.prints.some((p) => ids.has(p.s.id))))
    if (!ids?.size) return
    const first = prints.find((p) => ids.has(p.s.id))
    if (first && !prints.some((p) => ids.has(p.s.id) && visible(p))) reveal(first)
  }

  let tab: HTMLElement | null = null
  function choose() {
    const id = ctx.state.at
    for (const [x, b] of buttons) {
      if (x === id) b.setAttribute('aria-current', 'true')
      else b.removeAttribute('aria-current')
    }
    tab?.setAttribute('tabindex', '-1')
    tab = buttons.get(id ?? '') ?? buttons.get(prints[0]?.s.id) ?? null
    tab?.setAttribute('tabindex', '0')
  }

  /** Of a page that is longer than the window, its beginning. */
  const visible = (r: Rect) => r.y >= body.scrollTop - 4 && r.y + Math.min(r.h, body.clientHeight * 0.6) <= body.scrollTop + body.clientHeight + 4
  /** Brought into view, with what is around it. */
  function reveal(r: Rect, smooth = true) {
    if (!visible(r)) body.scrollTo({ top: r.y - Math.min(body.clientHeight * 0.32, Math.max(70, (body.clientHeight - r.h) / 2)), behavior: smooth && !calm() ? 'smooth' : 'instant' })
  }

  /** Large: what is marked, or when that is out of sight, the first thing in sight. */
  function large() {
    const marked = prints.find((p) => p.s.id === ctx.state.at && p.y + p.h > body.scrollTop && p.y < body.scrollTop + body.clientHeight)
    const to = marked ?? prints.find(visible) ?? prints.find((p) => p.y + p.h > body.scrollTop) ?? prints[0]
    if (to) ctx.open(to.s.id)
  }

  function go(key: string): boolean {
    const i = prints.findIndex((p) => p.s.id === (document.activeElement as HTMLElement | null)?.dataset.id)
    const from = prints[i] ?? prints.find((p) => p.s.id === ctx.state.at && visible(p))
    if (!from) return pick(prints.find(visible))
    const n = prints.indexOf(from)
    if (key === 'ArrowRight' || key === 'ArrowLeft') return pick(i < 0 ? from : prints[n + (key === 'ArrowRight' ? 1 : -1)])
    const down = key === 'ArrowDown'
    const others = prints.filter((p) => (down ? p.y > from.y + 1 : p.y < from.y - 1))
    const y = down ? Math.min(...others.map((p) => p.y)) : Math.max(...others.map((p) => p.y))
    const mid = from.x + from.w / 2
    return pick(others.filter((p) => p.y === y).sort((a, b) => Math.abs(a.x + a.w / 2 - mid) - Math.abs(b.x + b.w / 2 - mid))[0])
  }
  function pick(p: Print | undefined): boolean {
    if (!p) return false
    ctx.note(p.s.id)
    choose()
    buttons.get(p.s.id)!.focus({ preventScroll: true })
    reveal(p)
    return true
  }

  // ---- hands and keys ----

  addEventListener('keydown', (e) => {
    if (placeOf(ctx.state) !== 'sheet' || !freeKey(e)) return
    const k = e.key
    if (k.toLowerCase() === 'g' && !e.repeat) large()
    else if (k === '+' || k === '=') resize(1)
    else if (k === '-') resize(-1)
    else if (/^Arrow/.test(k) && !e.shiftKey) {
      if (!go(k)) return
    } else if (k === 'Home') scrollTo(0)
    else if (k === 'End') scrollTo(plan.h)
    else return
    e.preventDefault()
  }, { signal })

  let frame = 0
  body.addEventListener('scroll', () => (frame ||= requestAnimationFrame(() => ((frame = 0), where()))), { passive: true, signal })
  rail.addEventListener('wheel', (e) => e.ctrlKey || body.scrollBy(0, e.deltaY), { passive: true, signal })
  // The line is the bar of this page: it can be pressed and dragged.
  const drag = (e: PointerEvent) => {
    const r = rail.getBoundingClientRect()
    body.scrollTop = ((e.clientY - r.top - 12) / (r.height - 24)) * (plan.h + 40) - body.clientHeight / 2
  }
  rail.addEventListener('pointerdown', (e) => {
    if (e.button || (e.target instanceof Element && e.target.closest('button'))) return
    rail.setPointerCapture(e.pointerId)
    drag(e)
  }, { signal })
  rail.addEventListener('pointermove', (e) => rail.hasPointerCapture(e.pointerId) && drag(e), { signal })

  const watch = new ResizeObserver(() => {
    if (root.clientWidth === width) return signs()
    const keep = hold()
    relay()
    keep()
    where()
    clearTimeout(later)
    later = window.setTimeout(again, 150)
  })
  let later = 0

  relay()
  watch.observe(root)
  arrange.arrive()
  body.scrollTop = left.get(ctx) ?? 0
  const marked = prints.find((p) => p.s.id === ctx.state.at)
  if (marked) reveal(marked, false)
  where()
  ;(tab && ctx.state.at ? tab : body).focus({ preventScroll: true })

  return {
    update(prev: State) {
      const s = ctx.state
      if (s.device !== prev.device || s.full !== prev.full) {
        another(() => {})
        devices?.update()
        pages?.update()
        said.textContent = plural(prints.length, 'screen')
      }
      if (s.q !== prev.q) find()
      if (s.at !== prev.at) {
        choose()
        const p = prints.find((x) => x.s.id === s.at)
        if (p) reveal(p)
      }
    },
    destroy() {
      off.abort()
      watch.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(later)
      arrange.leave()
      left.set(ctx, body.scrollTop)
    },
    without(id) {
      for (const [x, b] of buttons) (b.firstElementChild as HTMLElement).style.visibility = x === id ? 'hidden' : ''
    },
    pictureOf(id) {
      const p = prints.find((x) => x.s.id === id)
      if (!p || p.y + p.h <= body.scrollTop || p.y >= body.scrollTop + body.clientHeight) return null
      const seen = within(el, buttons.get(id)!)
      // The large screen begins with the first window.
      const d = ctx.atlas.devices[p.s.device]
      const first = Math.min(seen.h, (seen.w * d.height) / d.width)
      return seen.y + first > 0 ? { ...seen, h: first } : null
    },
  }
}
