/** User stories: the list of them, and one as a line of screens to step or to play through. */
import './stories.css'
import { iconButton, nothing, popover } from '../controls'
import type { Ctx, Mount, Rect, Screen, State, Story } from '../ctx'
import { h } from '../dom'
import { icon } from '../icons'
import { animate, calm, EASE } from '../motion'
import { briefly, cropTop, firstPlace, NOT_RECORDED, type Step, stepsOf, varyOnBoth, wordsOf } from './logic'
import { deviceName, freeKey, picture, plural, windowOf, within } from './parts'
import { mark as marksOf } from './pixels'

const places = new WeakMap<Screen, Map<Screen, Promise<Rect | null>>>()
/** What compression alone does to a thumbnail stays under this. */
const LOSSY = 200
/** How long a step stays while the story plays, and when its button is pressed. In milliseconds. */
const BEAT = 2600
const PRESS = 1700
/** Under this many pixels for each step, the line below has dots without numbers. */
const DENSE = 26

/** Where a screen first differs from one it looks like, in its own CSS pixels; null when it does not look like it. */
function newOn(ctx: Ctx, was: Screen, s: Screen): Promise<Rect | null> {
  const known = places.get(s) ?? places.set(s, new Map()).get(s)!
  let p = known.get(was)
  if (!p) {
    const place = async (of: 'thumb' | 'shot') => {
      const [a, b] = await Promise.all([was, s].map(async (x) => {
        const img = new Image()
        img.src = ctx.url(x[of])
        await img.decode()
        return img
      }))
      const m = await marksOf(a, b, { css: [was.size.w, s.size.w], varies: varyOnBoth(was.varies, s.varies), off: () => false, notice: of === 'thumb' ? LOSSY : undefined })
      const at = m && firstPlace(m.cells, m.cols, m.bands)
      // The grid is as high as the longer of the two; what lies below this one is not on it.
      const k = s.size.w / b.naturalWidth
      const high = Math.max(a.naturalHeight, b.naturalHeight) * k
      return at && at.y * high < s.size.h ? { x: at.x * s.size.w, y: at.y * high, w: at.w * s.size.w, h: Math.min(at.h * high, s.size.h - at.y * high) } : null
    }
    // The small pictures are at hand and rule most pairs out; only the large ones tell where exactly.
    p = place('thumb').then((r) => r && place('shot')).catch(() => null)
    known.set(was, p)
  }
  return p
}

export const mountStories: Mount = (el, ctx) => {
  const { stories } = ctx.atlas
  if (!stories.length) {
    el.append(h('div', { class: 'nil' }, nothing({
      icon: 'route', title: 'No stories yet',
      text: 'A story is one person reaching one goal, told by screens of this atlas in the order they are walked. Write a few into the config, or ask the agent that keeps the atlas to do it.',
      code: "stories: [{ id: 'first-order', title: 'Order for the first time', who: 'Guest', device: 'phone', steps: ['home', 'basket'] }]",
    })))
    return { update() {}, destroy() {} }
  }

  const spy = new AbortController()
  let steps: Step[] = []
  let figures: HTMLElement[] = []
  let at = 0
  let told = stories[0]
  /** What `without` left out, and then a story was painted again. */
  let absent: string | null = null
  let lay = () => {}

  /** The device asked for, unless it has none of the story's screens: then the story's own. */
  const deviceOf = (t: Story) => {
    const d = ctx.state.device
    return d && t.steps.some((id) => ctx.screen(`${ctx.screen(id)?.screen}--${d}`)) ? d : t.device
  }
  const chosen = () => stories.find((t) => t.id === ctx.state.story) ?? stories[0]
  const tell = (t: Story) => ctx.go({ story: t.id, at: null })

  // ---- the frame ----

  const picks: { t: Story; el: HTMLElement; beads: HTMLElement }[] = []
  const pick = (t: Story) => {
    const beads = h('span', { class: 'st-beads', 'aria-hidden': 'true' }, ...t.steps.map(() => h('i')))
    const el = h('button', { class: 'st-pick', type: 'button', onclick: (e: MouseEvent) => (tell(t), list.close(), e.detail && rail.focus({ preventScroll: true })) },
      h('b', {}, t.title), h('span', { class: 'n', 'aria-label': plural(t.steps.length, 'step') }, String(t.steps.length)), h('span', { class: 'st-who' }, t.who), beads)
    picks.push({ t, el, beads })
    return el
  }
  const side = h('nav', { class: 'st-side', 'aria-label': 'Stories' }, h('h2', { class: 'st-side-name' }, 'Stories'), ...stories.map(pick))

  const name = h('h1', { class: 'st-name' })
  // Where there is no room beside the story, its name opens the list.
  const nameBtn = h('button', { class: 'st-name st-open', type: 'button', 'aria-label': 'Choose a story' })
  const menu = h('div', { class: 'st-menu' }, ...stories.map(pick))
  const list = popover(nameBtn, menu)
  const about = h('p', { class: 'quiet' })
  const note = h('p', { class: 'st-note', hidden: true })
  const track = h('ol', { class: 'st-track' })
  const rail = h('div', { class: 'st-rail', tabindex: '0', role: 'region' }, track)
  const play = h('button', { class: 'btn btn--primary st-play', type: 'button', 'data-key': 'Space', onclick: () => (timer ? pause() : start()) })
  const prev = iconButton('Previous step', 'chevronLeft', () => step(at - 1), { key: '←', size: 16 })
  const next = iconButton('Next step', 'chevronRight', () => step(at + 1), { key: '→', size: 16 })
  const line = h('ol', { class: 'st-line' })
  const count = h('span', { class: 'n st-count' })
  const said = h('p', { class: 'unseen', role: 'status' })
  const large = h('button', { class: 'btn', type: 'button', 'data-tip': 'This step, large', 'data-key': 'Enter', onclick: () => open(at) }, icon('expand', 13), 'Open large')
  const root = h('div', { class: 'st' }, side, h('div', { class: 'st-main' },
    h('header', { class: 'st-head' }, h('div', { class: 'st-head-text' }, name, nameBtn, menu, about), large),
    note, rail, h('footer', { class: 'st-foot' }, play, prev, next, line, count, said)))
  el.append(root)

  // ---- one story ----

  function paint(arrives = false) {
    pause()
    const t = (told = chosen())
    // The first one was not asked for by its name; a link to this place should still find it when another one is first.
    if (ctx.state.story !== t.id) ctx.note(ctx.state.at, t.id)
    const device = deviceOf(t)
    steps = stepsOf(t, device, ctx.screen, ctx.outOf)
    at = chosenStep()
    const draft = () => t.draft && h('span', { class: 'st-draft', 'data-tip': 'Nobody has confirmed this story yet' }, 'Draft')
    name.replaceChildren(h('span', {}, t.title), draft() || '')
    nameBtn.replaceChildren(h('span', {}, t.title), icon('chevronDown', 15))
    about.replaceChildren(h('span', { class: 'st-by' }, t.who), t.goal && t.goal !== t.title ? h('span', {}, t.goal) : '')
    rail.setAttribute('aria-label', `The screens of ${t.title}`)
    say(t, device)
    for (const p of picks) {
      if (p.t === t) p.el.setAttribute('aria-current', 'true')
      else p.el.removeAttribute('aria-current')
    }
    figures = steps.map((s, i) => figure(s, i, device))
    track.className = `st-track is-${ctx.kind(device)}`
    track.replaceChildren(...figures)
    line.replaceChildren(...steps.map(bead))
    if (!steps.length) track.replaceChildren(h('li', { class: 'st-none' }, 'None of the screens of this story is in the atlas.'))
    lay = () => layout(device)
    lay()
    without(absent)
    reveal(false)
    if (arrives) void animate(track, [{ opacity: 0, transform: 'translateX(24px)' }, { opacity: 1, transform: 'none' }])
  }

  /** That these are not the screens the story was written with. */
  function say(t: Story, device: string) {
    const asked = ctx.state.device
    const missing = steps.filter((s) => !s.shown).length
    const back = (d: string | null, name: string) => h('button', { class: 'link', type: 'button', onclick: () => ctx.go({ device: d }) }, name)
    note.hidden = !(asked && asked !== device) && device === t.device
    if (note.hidden) return
    if (device === t.device) note.replaceChildren(`None of these screens was captured on ${deviceName(ctx, asked!)}. This is ${deviceName(ctx, device)}. `, back(null, 'All devices'))
    else note.replaceChildren(`Told on ${deviceName(ctx, t.device)}, seen on ${deviceName(ctx, device)}${missing ? `, where ${missing} of ${steps.length} ${missing === 1 ? 'was' : 'were'} not captured` : ''}. `, back(t.device, `Show on ${deviceName(ctx, t.device)}`))
  }

  /** The step in the address, counted from 1 there. */
  const chosenStep = () => Math.max(0, Math.min(steps.length, Math.trunc(Number(ctx.state.at)) || 1) - 1)

  /** For a step that looks like the one before it, and nobody saw the button between: what is new on it. */
  function alike(i: number): Promise<Rect | null> | undefined {
    const [was, s] = [steps[i - 1], steps[i]]
    if (!was?.shown || !s.shown || was.edge || was.shown === s.shown) return
    return newOn(ctx, was.shown, s.shown)
  }

  function figure(s: Step, i: number, device: string): HTMLElement {
    const { title } = s.shown ?? s.told
    const cap = h('div', { class: 'st-cap' }, h('span', { class: 'st-num' }, String(i + 1)), h('b', { 'data-tip': title, 'data-cut': true }, title))
    const go = i < steps.length - 1 && way(s)
    if (!s.shown) return h('li', { class: 'st-step is-missing' }, h('div', { class: 'st-win' }, h('p', {}, `Not captured on ${deviceName(ctx, device)}`)), cap, go)
    return h('li', { class: 'st-step' }, shot(s, s.shown, i), cap, go)
  }

  /** What a press on the picture does: it goes to that step, and only the current one opens. */
  function call(b: Element, shown: Screen, i: number) {
    b.setAttribute('aria-label', `${i === at ? 'Open' : `Step ${i + 1}:`} ${shown.title}${b.querySelector('.st-new') ? '. New here: part of the picture' : ''}`)
  }

  function shot(s: Step, shown: Screen, i: number) {
    const { h: high } = shown.size
    const win = windowOf(ctx, shown).h
    const pic = picture(ctx.url(shown.thumb), ctx.url(shown.shot), `Screenshot of ${shown.title}`, 'lazy')
    const pct = (v: number, of: number) => `${(v / of) * 100}%`
    const box = (r: Rect, top: number) => ({ left: pct(r.x, shown.size.w), top: pct(r.y - top, win), width: pct(r.w, shown.size.w), height: pct(r.h, win) })
    const r = s.edge?.rect ?? null
    const press = r && h('span', { class: 'st-press' })
    // The page goes on above or below: where on it this window is, as a scroll bar says it.
    const bar = high > win * 1.04 && h('i', { class: 'st-bar', style: { height: pct(win, high) } })
    const b = h('button', { class: 'st-win', type: 'button', onclick: (e: MouseEvent) => (at === i ? open(i) : (step(i), e.detail && rail.focus({ preventScroll: true }))) },
      h('span', { class: 'st-clip' }, pic.el, bar), press)
    const small = pic.el.querySelector('img')!
    small.addEventListener('error', () => {
      small.remove()
      void pic.ready.then((full) => full || pic.el.replaceWith(h('span', { class: 'st-lost' }, icon('image', 18), 'The picture is missing')))
    }, { once: true })
    const from = (top: number) => {
      Object.assign(pic.el.style, { height: pct(high, win), top: pct(-top, win) })
      if (bar) bar.style.top = pct(top, high)
      if (r && press) Object.assign(press.style, box(r, top))
    }
    from(cropTop(r, high, win))
    void alike(i)?.then((what) => {
      if (!what) return
      const top = cropTop(r ?? what, high, win)
      from(top)
      if (what.y >= top + win || what.y + what.h <= top) return
      b.append(h('span', { class: `st-new${(what.y - top) / win < 0.06 ? ' is-top' : ''}`, style: box(what, top) }, h('span', {}, 'New here')))
      call(b, shown, i)
    })
    return b
  }

  /** The arrow to the next step with the words of the button that leads there, level with that button. */
  function way(s: Step) {
    const [words, all] = [briefly(s.edge?.label), wordsOf(s.edge?.label)]
    const win = s.shown ? windowOf(ctx, s.shown).h : 1
    const r = s.shown && s.edge?.rect
    const y = r ? (r.y + r.h / 2 - cropTop(r, s.shown!.size.h, win)) / win : 0.5
    return h('div', { class: `st-way${s.edge ? '' : ' is-guess'}`, style: { '--y': Math.min(0.86, Math.max(0.06, y)).toFixed(4) } },
      h('span', { class: 'st-arrow', 'aria-hidden': 'true' }, h('i')),
      h('span', { class: 'st-words', 'data-tip': s.edge ? (all !== words || words.length > 34 ? all : null) : 'The capture did not see which button leads on' },
        ...(s.edge ? [h('span', { class: 'unseen' }, 'Press '), words || 'The marked button'] : [NOT_RECORDED])))
  }

  const bead = (s: Step, i: number) => h('li', { style: { '--at': steps.length > 1 ? i / (steps.length - 1) : 0 } },
    h('button', { class: s.shown ? null : 'is-missing', type: 'button', 'aria-label': `Step ${i + 1}: ${(s.shown ?? s.told).title}`, 'data-tip': (s.shown ?? s.told).title, onclick: (e: MouseEvent) => (step(i), e.detail && rail.focus({ preventScroll: true })) }, h('span', {}, String(i + 1))))

  /** Pictures as large as the height allows, but the next one always shows. */
  function layout(device: string) {
    const d = ctx.atlas.devices[device]
    const first = steps.find((s) => s.shown)?.shown
    const win = first ? windowOf(ctx, first) : { w: d.width, h: d.height }
    const [w, high] = [rail.clientWidth, rail.clientHeight]
    if (!w || !high) return
    const k = Math.min(1, Math.max(160, high - 74) / win.h, (w * 0.72) / win.w)
    root.style.setProperty('--w', `${Math.round(win.w * k)}px`)
    root.style.setProperty('--h', `${Math.round(win.h * k)}px`)
    line.classList.toggle('is-dense', line.clientWidth < DENSE * steps.length)
  }

  function mark() {
    figures.forEach((f, i) => {
      f.classList.toggle('is-now', i === at)
      f.classList.toggle('is-past', i < at)
      if (i === at) f.setAttribute('aria-current', 'step')
      else f.removeAttribute('aria-current')
      const [b, shown] = [f.querySelector('button.st-win'), steps[i].shown]
      if (b && shown) call(b, shown, i)
    })
    ;[...line.children].forEach((b, i) => {
      b.classList.toggle('is-now', i === at)
      b.classList.toggle('is-past', i < at)
      if (i === at) b.firstElementChild!.setAttribute('aria-current', 'step')
      else b.firstElementChild!.removeAttribute('aria-current')
    })
    for (const p of picks) [...p.beads.children].forEach((b, i) => b.classList.toggle('is-past', p.t === told && i <= at))
    line.style.setProperty('--done', String(steps.length > 1 ? at / (steps.length - 1) : 0))
    count.textContent = steps.length ? `${at + 1} of ${steps.length}` : ''
    prev.disabled = at <= 0
    next.disabled = at >= steps.length - 1
    play.disabled = steps.length < 2
    large.disabled = !steps[at]?.shown
  }

  function reveal(moves: boolean) {
    mark()
    const f = figures[at]
    if (f) rail.scrollTo({ left: f.offsetLeft + f.offsetWidth / 2 - rail.clientWidth / 2, behavior: moves && !calm() ? 'smooth' : 'instant' })
  }

  /** Somebody chose this one. While the story plays, it goes on from here. */
  function step(to: number) {
    if (!figures[to]) return
    at = to
    ctx.note(String(to + 1))
    reveal(true)
    const s = steps[at]
    said.textContent = `Step ${at + 1} of ${steps.length}: ${(s.shown ?? s.told).title}`
    if (timer) beat()
  }

  function open(i: number) {
    const s = steps[i]?.shown
    if (!s) return
    pause()
    ctx.note(String(i + 1))
    ctx.open(s.id)
  }

  // ---- playing ----

  let timer = 0
  let still = new AbortController()
  function dress() {
    play.replaceChildren(icon(timer ? 'pause' : 'play', 13), timer ? 'Pause' : 'Play')
    play.dataset.tip = timer ? 'Stop here' : 'Go through the story step by step'
  }
  function start() {
    // `beat` runs from `step` too, and only while the timer is set.
    timer = -1
    if (at >= steps.length - 1) step(0)
    else beat()
    dress()
  }
  function pause() {
    clearTimeout(timer)
    timer = 0
    still.abort()
    dress()
  }
  /** This step for its time, then its button is pressed and the next one comes. */
  function beat() {
    clearTimeout(timer)
    still.abort()
    still = new AbortController()
    timer = window.setTimeout(() => (at < steps.length - 1 ? step(at + 1) : pause()), BEAT)
    const { signal } = still
    const f = figures[at]
    const press = f.querySelector('.st-press')
    if (press) void animate(press, [{ transform: 'none' }, { transform: 'scale(1.06)', offset: 0.45 }, { transform: 'none' }], { ms: 440, delay: PRESS, signal })
    const arrow = f.querySelector('.st-arrow > i')
    if (arrow) void animate(arrow, [{ transform: 'scaleX(0)' }, { transform: 'none' }], { ms: 420, delay: PRESS + 240, ease: EASE.move, signal })
  }

  // ---- keys and life ----

  // Whoever takes hold of the line wants to look for himself.
  rail.addEventListener('touchstart', () => timer && pause(), { passive: true })
  rail.addEventListener('wheel', (e) => {
    if (timer) pause()
    // The line only goes sideways, and most wheels only up and down.
    if (!e.deltaX && !e.shiftKey) rail.scrollLeft += e.deltaMode ? e.deltaY * 32 : e.deltaY
  }, { passive: true })
  document.addEventListener('visibilitychange', () => document.hidden && pause(), { signal: spy.signal })

  addEventListener('keydown', (e) => {
    if (ctx.state.view !== 'stories' || !freeKey(e) || e.shiftKey || el.inert) return
    const onButton = e.target instanceof Element && !!e.target.closest('button, a')
    const other = stories[stories.indexOf(told) + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? NaN)]
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: steps.length - 1 }[e.key]
    if (to !== undefined) step(to)
    else if (/^Arrow(Up|Down)$/.test(e.key)) other && tell(other)
    else if (e.key === ' ' && !onButton) play.disabled || (timer ? pause() : start())
    else if (e.key === 'Enter' && !onButton) open(at)
    else return
    e.preventDefault()
  }, { signal: spy.signal })

  const watch = new ResizeObserver(() => (lay(), reveal(false)))
  paint()
  watch.observe(rail)

  function without(id: string | null) {
    absent = id
    const i = id ? seen(id) : -1
    figures.forEach((f, k) => f.classList.toggle('is-away', k === i))
  }
  /** The step that shows a screen, the current one before all others. */
  const seen = (id: string) => (steps[at]?.shown?.id === id ? at : steps.findIndex((s) => s.shown?.id === id))

  return {
    update(was: State) {
      const s = ctx.state
      if (told !== chosen() || was.device !== s.device) paint(true)
      else if (was.at !== s.at && chosenStep() !== at) {
        pause()
        at = chosenStep()
        reveal(true)
      }
    },
    destroy() {
      pause()
      list.close()
      spy.abort()
      watch.disconnect()
      root.remove()
    },
    pictureOf(id) {
      const pic = figures[seen(id)]?.querySelector('.st-clip')
      return pic ? within(el, pic, track.classList.contains('is-phone') ? 5 : 0) : null
    },
    without,
  }
}
