/** One screen, large, wired to where it comes from and where it leads; the others wait in the strip below. */
import './one.css'
import { areaDot, iconButton, segmented } from '../controls'
import { type Mount, placeOf, type Screen, type State } from '../ctx'
import { KIND_ICON } from '../device'
import { h } from '../dom'
import { askHost, hosted } from '../host'
import { icon } from '../icons'
import { animate, calm, MS } from '../motion'
import { arrangement } from './arrangement'
import { details } from './details'
import { type Asks, type DoorLayer, doorLayer, doorTips } from './doors'
import { missingFrom, variants } from './logic'
import { areaName, deviceName, freeKey, windowOf, within } from './parts'
import { shownPicture } from './picture'
import { type Placing, placing } from './placing'
import { strip } from './strip'
import { shownOn, type Stop, stopsOf, waysOf } from './walk'
import { wayLists, wireLayer } from './ways'
import { whereabouts } from './whereabouts'

/** Kept while the page lives: the next screen should not reset the switches. */
const kept = { doors: true, live: false, actual: false, info: false }

/** How a screen came to be shown. `by` is the side it comes from; 0: it is just there. */
interface Coming { by: -1 | 0 | 1; /** A key is held down: nothing may take time. */ held?: boolean; /** Where the page was left. */ back?: boolean }

export const mountOne: Mount = (el, ctx) => {
  const off = new AbortController()
  const { signal } = off
  const scrolled = new Map<string, number>()
  const every = stopsOf(ctx.atlas, null)
  let stops: Stop[] = []
  let now = ctx.screen(ctx.state.at)!
  let stop = every.find((x) => x.on.includes(now))!
  /** The device one wants to look at. A screen that is not there on it does not change that. */
  let want = ctx.state.device ?? now.device
  let coming: Coming = { by: 0, back: true }
  let doors: DoorLayer | null = null
  let ways = { ins: waysOf([], () => false), outs: waysOf([], () => false) }
  let place: Placing | null = null
  /** The picture is on its way here, or away. */
  let absent: string | null = null

  // ---- what there is ----

  const title = h('h2', { class: 'can-copy' })
  const crumb = h('p', { class: 'one-crumb' })
  const twins = h('div', { class: 'one-twins' })
  const said = h('p', { class: 'unseen', role: 'status' })
  const arrange = arrangement(ctx, 'one', () => ctx.go({ sheet: true }))
  const tool = (name: string, i: Parameters<typeof iconButton>[1], key: string, press: () => void) => iconButton(name, i, press, { key, pressed: false })
  const doorsBtn = tool('Doors on the picture', 'pointer', 'B', () => ((kept.doors = !kept.doors), dress()))
  const sizeBtn = tool('Actual size', 'actual', 'A', () => ((kept.actual = !kept.actual), dress(), layout()))
  const liveBtn = tool('The page itself, to select text', 'fileCode', 'L', () => ((kept.live = !kept.live), dress(), picture()))
  const infoBtn = tool('Details', 'info', 'I', () => info(!kept.info))
  infoBtn.setAttribute('aria-controls', 'about-screen')
  const find = hosted && iconButton('Find a screen or button', 'search', () => ctx.find(find as HTMLElement), { key: '/' })
  if (find) find.dataset.find = ''

  const pic = shownPicture(ctx, () => wire())
  const below = h('button', { class: 'one-below', type: 'button', tabindex: '-1', onclick: () => (atEnd() ? scrollTo(0) : scrollBy(0.9)) })
  const stage = h('div', { class: 'one-stage' })
  const root = h('section', { class: 'one', 'aria-label': 'One screen' })
  const tips = doorTips(root)
  const asks: Asks = {
    follow: (id) => open(id, 1),
    light,
    key: (id) => {
      const i = ways.outs.own.findIndex((e) => e.to === id)
      return i >= 0 && i < 9 ? String(i + 1) : null
    },
    listed: (id) => place?.lists !== 'none' && !kept.live && !!lists.out.querySelector(`:scope > [data-to="${CSS.escape(id)}"]`),
  }
  const lists = wayLists(ctx, { follow: (id) => open(id, ways.ins.own.some((e) => e.from === id) && !ways.outs.own.some((e) => e.to === id) ? -1 : 1), light,
    gone(path) {
      for (const b of pic.page.querySelectorAll<HTMLElement>('.door')) b.classList.toggle('is-hot', !!path && b.dataset.gone === path)
    },
    seek: (m) => place && scrollTo(m.y * place.k - place.frame.h * 0.3),
    add: (pages) => askHost({ what: 'add', screen: now.id, pages }),
  })
  const wires = wireLayer(stage, lists.into, lists.out)
  const facts = details(ctx, {
    follow: (id) => open(id, 1), close: () => info(false),
    point: (d) => {
      for (const b of pic.page.querySelectorAll('.door')) b.classList.remove('is-hot')
      if (d) void doors?.list.then((all) => pic.page.querySelectorAll('.door')[all.indexOf(d)]?.classList.add('is-hot'))
    },
  })
  const mini = whereabouts(ctx, () => ({ w: el.clientWidth, h: el.clientHeight }), () => ctx.go({ view: 'map' }), signal)
  const film = strip(ctx, { go: (s) => open(s.id, order(s) < order(now) ? -1 : 1), step }, mini.el)

  stage.append(lists.into, pic.el, lists.out, wires.el, below)
  root.append(
    h('header', { class: 'one-head' },
      h('div', { class: 'one-left' }, arrange.el, twins),
      h('div', { class: 'one-title' }, title, crumb),
      h('div', { class: 'one-tools', role: 'group', 'aria-label': 'This screen' }, find, doorsBtn, sizeBtn, liveBtn, infoBtn)),
    h('div', { class: 'one-body' }, stage, facts.el), film.el, said)
  el.append(root)

  function dress() {
    doorsBtn.setAttribute('aria-pressed', String(kept.doors))
    sizeBtn.setAttribute('aria-pressed', String(kept.actual))
    liveBtn.setAttribute('aria-pressed', String(kept.live && !!now.page))
    infoBtn.setAttribute('aria-pressed', String(kept.info))
    doorsBtn.disabled = kept.live && !!now.page
    liveBtn.hidden = !now.page
    root.classList.toggle('has-doors', kept.doors)
    root.classList.toggle('is-live', kept.live && !!now.page)
    facts.el.hidden = !kept.info
  }

  function info(show: boolean) {
    const held = facts.el.contains(document.activeElement)
    kept.info = show
    dress()
    if (show) {
      about()
      facts.el.focus({ preventScroll: true })
      void animate(facts.el, [{ transform: 'translateX(12px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { ms: MS.panel })
    } else if (held) focus()
    layout()
  }

  // ---- from one to the next ----

  const order = (s: Screen) => every.findIndex((x) => x.key === s.screen)

  function step(by: number, held = false) {
    // By the order of all: a screen that the device filter leaves out still has neighbours in it.
    let i = order(now) + by
    while (every[i] && !stops.some((x) => x.key === every[i].key)) i += by
    const to = every[i]
    if (to) return turn(shownOn(to, want), { by: by < 0 ? -1 : 1, held })
    if (!held) void animate(pic.el, [{ transform: 'none' }, { transform: `translateX(${by * -9}px)` }, { transform: 'none' }], { ms: MS.slide })
  }

  /** The next one in the row. It is on the screen before the address knows: the browser would not follow a held key. */
  function turn(s: Screen, how: Coming) {
    coming = how
    if (absent) return ctx.go({ at: s.id })
    show(s)
    clearTimeout(late)
    late = window.setTimeout(settle, 120)
  }
  let late = 0
  function settle() {
    clearTimeout(late)
    // Behind the view that has taken its place it may still hear a key.
    if (placeOf(ctx.state) === 'one') ctx.note(now.id)
  }

  /** Through a door, or from a list: a step that Back takes back. */
  function open(id: string, by: -1 | 1) {
    if (id === now.id) return
    coming = { by }
    ctx.go({ at: id })
  }

  function show(s: Screen) {
    scrolled.set(now.id, pic.win.scrollTop)
    const another = s.screen !== now.screen
    now = s
    stop = every.find((x) => x.on.includes(s))!
    // Whoever opens it on a device although there was the wanted one wants this one.
    if (stop.on.some((x) => x.device === want)) want = s.device
    const has = (id: string) => !!ctx.screen(id)
    const [i, o] = [waysOf(ctx.into(s.id), has), waysOf(ctx.outOf(s.id), has)]
    // What leads here has no place on this page to be sorted by: the walked ways first.
    i.own.sort((a, b) => Number(b.step) - Number(a.step))
    ways = { ins: i, outs: o }
    head()
    lists.show(ways.ins, ways.outs)
    picture()
    if (!coming.back) pic.win.scrollTo(0, 0)
    else pic.win.scrollTo(0, scrolled.get(s.id) ?? 0)
    if (kept.info) about()
    move(another)
    ahead()
    if (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected) focus()
    clearTimeout(telling)
    telling = window.setTimeout(() => (said.textContent = `${s.title}, ${deviceName(ctx, s.device)}, ${where()}`), 350)
    coming = { by: 0 }
  }
  let telling = 0

  function move(another: boolean) {
    const { by, held } = coming
    if (!by || held || !another) return
    void animate(pic.el, [{ transform: `translateX(${by * 30}px)`, opacity: 0.8 }, { transform: 'none', opacity: 1 }], { ms: MS.step })
    for (const x of [lists.into, lists.out, wires.el]) void animate(x, [{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }], { ms: 360, ease: 'ease-out' })
  }

  let soon = 0
  function ahead() {
    clearTimeout(soon)
    // Not while a key is held: what flies past needs no picture.
    soon = window.setTimeout(() => {
      const i = stops.indexOf(stops.find((x) => x.key === now.screen)!)
      for (const by of [2, -1, 1]) {
        const s = stops[i + by] && shownOn(stops[i + by], want)
        if (!s) continue
        pic.ahead(s)
        void ctx.spots(s.id).catch(() => {})
      }
      pic.ahead(now)
    }, coming.held ? 220 : 40)
  }

  /** Focus for the keyboard's sake; nobody asked where it is, so no ring until it comes back. */
  function focus() {
    pic.win.classList.add('is-led')
    pic.win.focus({ preventScroll: true })
  }
  pic.win.addEventListener('blur', () => pic.win.classList.remove('is-led'), { signal })

  // ---- the head ----

  const where = () => {
    const i = stops.findIndex((x) => x.key === now.screen)
    return i < 0 ? '' : `${i + 1} of ${stops.length}`
  }

  function head() {
    const { device } = ctx.state
    stops = device ? every.filter((x) => x.on.some((s) => s.device === device)) : every
    const lacks = device && !stop.on.some((x) => x.device === device)
    title.textContent = now.title
    crumb.replaceChildren(areaDot(ctx, now.area), h('span', { class: 'one-place' }, [areaName(ctx, now.area), now.group].filter(Boolean).join(' › ')),
      lacks ? h('span', { class: 'n is-warn' }, `not captured on ${deviceName(ctx, device)}`) : h('span', { class: 'n' }, where()),
      // The one switch for it here: another row of devices beside the ones of this screen would look like the same thing twice.
      device ? h('button', { class: 'one-only', type: 'button', 'aria-label': `Only ${deviceName(ctx, device)}. Show all devices`, 'data-tip': 'Show all devices', onclick: () => ctx.go({ device: null }) }, icon(KIND_ICON[ctx.kind(device)], 11), 'only', icon('x', 10)) : '')
    const { devices, themes } = variants(ctx.atlas.screens, now)
    const turnTo = (x: Screen) => {
      want = x.device
      ctx.go({ at: x.id, device: device ? x.device : null })
    }
    const pick = (name: string, list: Screen[], look: (x: Screen) => { name: string; icon: Parameters<typeof icon>[0] }, key?: string) => {
      if (list.length < 2) return ''
      const seg = segmented(name, list.map((x) => ({ id: x.id, tip: `This screen: ${look(x).name}`, key, ...look(x) })), (id) => id !== now.id && turnTo(ctx.screen(id)!))
      seg.set(now.id)
      return seg.el
    }
    const what = [...devices, ...themes].map((x) => x.id).join()
    // The same choice again keeps its switch, so that the thumb slides.
    if (twins.dataset.of === what) for (const b of twins.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.id === now.id))
    else {
      twins.dataset.of = what
      twins.replaceChildren(
        pick('Device', devices, (x) => ({ name: deviceName(ctx, x.device), icon: KIND_ICON[ctx.kind(x.device)] }), 'D'),
        pick('Theme', themes, (x) => (x.theme === 'dark' ? { name: 'Dark', icon: 'moon' } : { name: 'Light', icon: 'sun' })))
    }
    dress()
    const i = stops.findIndex((x) => x.key === now.screen)
    const ends: [boolean, boolean] = i < 0 ? [false, false] : [i === 0, i === stops.length - 1]
    film.update(stops, stop, want, ends, !coming.by || !!coming.held)
    mini.show(now.id)
  }

  const about = () => facts.show({ s: now, ins: ways.ins, outs: ways.outs, doors: doors?.list ?? Promise.resolve([]) })

  // ---- the picture ----

  function picture() {
    const live = kept.live && !!now.page
    tips.hide()
    pic.show(now, live)
    doors = live ? null : doorLayer(ctx, now, ways.outs.own, tips, asks)
    if (doors) pic.page.append(doors.el)
    const mine = doors
    lists.missing([])
    void mine?.list.then((all) => mine === doors && lists.missing(missingFrom(all)))
    layout()
  }
  pic.page.addEventListener('click', (e) => !(e.target instanceof Element && e.target.closest('.door')) && doors?.flash(), { signal })

  function layout() {
    if (!stage.clientWidth) return
    place = placing({ w: stage.clientWidth, h: stage.clientHeight, win: windowOf(ctx, now), page: now.size, kind: ctx.kind(now.device), actual: kept.actual })
    const { frame, k, lists: which, side } = place
    root.classList.toggle('has-out', which !== 'none')
    root.classList.toggle('has-in', which === 'both')
    Object.assign(pic.el.style, { left: `${frame.x}px`, top: `${frame.y}px`, width: `${frame.w}px`, height: `${frame.h}px` })
    lists.out.style.width = lists.into.style.width = `${side}px`
    lists.out.style.left = `${place.out}px`
    lists.into.style.left = `${place.into}px`
    // Just under what it speaks of, as long as there is room.
    // Under the picture, or on it: never half and half.
    const under = frame.y + frame.h + rim() + 8
    below.style.top = `${under + 25 + 4 <= stage.clientHeight ? under : frame.y + frame.h - 25 - 12}px`
    pic.size(k)
    wire()
  }

  /** The edge around it, as in one.css. */
  const rim = () => (ctx.kind(now.device) === 'desktop' ? 0 : 7)
  const round = () => parseFloat(getComputedStyle(pic.el).borderTopLeftRadius) || 0

  function wire() {
    if (!place) return
    if (place.lists === 'none' || (kept.live && now.page) || pic.el.classList.contains('is-lost')) wires.clear()
    else {
      const phone = pic.el.classList.contains('is-phone')
      wires.draw(ways.outs.own, pic.page.querySelectorAll('.door-lead'), { frame: place.frame, radius: round(), rim: rim(), scroll: pic.win.scrollTop, k: place.k })
      wires.el.classList.toggle('is-phone', phone)
    }
    more()
  }

  const rest = () => pic.win.scrollHeight - pic.win.clientHeight - pic.win.scrollTop
  const atEnd = () => rest() < 0.05 * pic.win.clientHeight
  /** How much of the page is below. Its bar is hidden: it would take its width from the page. */
  function more() {
    const high = pic.win.clientHeight
    const left = rest() / high
    below.hidden = (kept.live && !!now.page) || pic.win.scrollHeight < high * 1.05
    const up = atEnd()
    const windows = left < 2.8 ? Math.round(left * 2) / 2 : Math.round(left)
    const text = up ? 'To the top' : left < 0.95 ? 'Goes on below' : `${windows} more ${windows === 1 ? 'window' : 'windows'} below`
    if (below.textContent !== text) below.replaceChildren(icon(up ? 'arrowUp' : 'arrowDown', 12), text)
  }

  /** Lights a way at all its ends: the door on the picture, its wire, its card. */
  function light(id: string | null, came = false) {
    root.classList.toggle('is-lit', id !== null)
    for (const x of root.querySelectorAll('.is-hot')) x.classList.remove('is-hot')
    if (!id) return
    const all = came ? '.is-in > .way, .wire.is-was' : '.door, .door-lead, .is-out > .way, .wire:not(.is-was)'
    for (const x of root.querySelectorAll(`:is(${all})[data-to="${CSS.escape(id)}"]`)) x.classList.add('is-hot')
    const s = ctx.screen(id)
    if (s) pic.ahead(s)
  }

  const scrollTo = (top: number) => pic.win.scrollTo({ top, behavior: calm() ? 'instant' : 'smooth' })
  const scrollBy = (windows: number, held = false) => pic.win.scrollBy({ top: windows * pic.win.clientHeight, behavior: held || calm() ? 'instant' : 'smooth' })

  // ---- keys and life ----

  pic.win.addEventListener('scroll', () => (tips.hide(), wire()), { passive: true, signal })
  for (const list of [lists.into, lists.out]) list.addEventListener('scroll', wire, { passive: true, signal })
  lists.onFold = wire
  // Beside the picture there is nothing else a wheel could mean.
  stage.addEventListener('wheel', (e) => {
    if (e.ctrlKey || !(e.target instanceof Element) || e.target.closest('.pic-win, .ways')) return
    pic.win.scrollBy(e.deltaX, e.deltaY)
  }, { passive: true, signal })

  const keys: Record<string, (e: KeyboardEvent) => void> = {
    ArrowLeft: (e) => step(-1, e.repeat), ArrowRight: (e) => step(1, e.repeat),
    ArrowUp: (e) => scrollBy(e.repeat ? -0.12 : -0.6, e.repeat), ArrowDown: (e) => scrollBy(e.repeat ? 0.12 : 0.6, e.repeat),
    PageUp: () => scrollBy(-0.9), PageDown: () => scrollBy(0.9), Home: () => scrollTo(0), End: () => scrollTo(pic.win.scrollHeight),
    b: () => doorsBtn.click(), a: () => sizeBtn.click(), l: () => liveBtn.hidden || liveBtn.click(), i: () => info(!kept.info),
    d: () => {
      const { on } = stop
      if (on.length > 1) twins.querySelector<HTMLElement>(`[data-id="${CSS.escape(on[(on.indexOf(now) + 1) % on.length].id)}"]`)?.click()
    },
  }
  addEventListener('keydown', (e) => {
    if (placeOf(ctx.state) !== 'one') return
    // Before anybody else reads where we are.
    if (!/^Arrow/.test(e.key)) settle()
    if (!freeKey(e)) return
    if (e.shiftKey) {
      // Sideways over a page in its actual size.
      if (!/^Arrow(Left|Right)$/.test(e.key) || !pic.win.classList.contains('is-wide')) return
      pic.win.scrollBy({ left: (e.key === 'ArrowLeft' ? -0.4 : 0.4) * pic.win.clientWidth, behavior: calm() ? 'instant' : 'smooth' })
      return e.preventDefault()
    }
    const t = e.target instanceof Element ? e.target : null
    if (e.key === 'Escape' && kept.info && facts.el.contains(t)) info(false)
    else if (e.key === 'Enter') {
      const to = ways.outs.own.find((x) => x.step) ?? ways.outs.own[0]
      if (!to || t?.closest('button, a, summary')) return
      if (!e.repeat) open(to.to, 1)
    } else if (/^[1-9]$/.test(e.key)) {
      const to = ways.outs.own[Number(e.key) - 1]
      if (to && !e.repeat) open(to.to, 1)
    } else {
      const act = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key]
      if (!act || (e.repeat && !/^Arrow/.test(e.key)) || (t && facts.el.contains(t) && !/^(ArrowLeft|ArrowRight|.)$/.test(e.key))) return
      act(e)
    }
    e.preventDefault()
  }, { signal })
  addEventListener('pointerdown', settle, { capture: true, signal })
  const watch = new ResizeObserver(layout)
  watch.observe(stage)

  arrange.arrive()
  show(now)
  focus()

  return {
    update(prev: State) {
      const { at, device } = ctx.state
      if (device && device !== prev.device) want = device
      const s = ctx.screen(at)
      if (s && s.id !== now.id) {
        // Not by a door or an arrow: Back finds the page where it was left.
        if (!coming.by && s.screen !== now.screen) coming = { by: 0, back: true }
        show(s)
      } else head()
    },
    destroy() {
      off.abort()
      watch.disconnect()
      for (const t of [late, telling, soon]) clearTimeout(t)
      arrange.leave()
      root.remove()
    },
    without(id) {
      absent = id
      root.classList.toggle('is-waiting', !!id && id === now.id)
    },
    pictureOf: (id) => (id === now.id ? within(el, pic.el, rim()) : null),
    settle,
  }
}
