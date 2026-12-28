/** The map: all screens at once, and the ways of the one you point at. See docs/format.md for `global` and `step`. */
import type { Ctx, Edge, Mount, Rect, Seen, State, View } from '../ctx'
import { button, nothing } from '../controls'
import type { Hit } from '../find'
import { h } from '../dom'
import { hosted } from '../host'
import { calm, MS } from '../motion'
import { onTheme } from '../theme'
import { BLOWN, type Cam, clamp, fit, flight, type Inset, isNotched, keep, reveal, type Size, within, zoomAt } from './camera'
import { type Badge, NUMBERED, Painter, type Way } from './draw'
import { hud, type Layer, type Layers } from './hud'
import { CAP, type Card, CARD, cardAt, FRAME, headAt, headOf, type Layout, layOut, toward } from './layout'
import './map.css'
import { Pictures, type Smalls } from './pictures'
import { curve } from './route'
import { type Tints, tints } from './tints'
import { lit, sorted, waysOf, type Ways, type WayKind } from './ways'

/** What is remembered while another view is in front. */
interface Kept { l: Layout; full: boolean; cam: Cam; whole: boolean; shoved: boolean; device: string | null; win: Size; layers: Layers }
const kept = new WeakMap<Ctx, Kept>()
const smalls = new WeakMap<Ctx, Smalls>()

/** How much light is left on the others: beside a screen that is chosen, one that is pointed at, and what was found. */
const DIM = { chosen: 0.45, hover: 0.62, found: 0.4 }
/** More ways than this and a search shows its screens only. */
const FEW = 12
/** The dashes run for so long after something was asked, and stand still after that. */
const RUNS = 4000
const SPEED = 0.044
/** After this long a press is no longer the first of two. */
const DOUBLE = 220
/** From this zoom on a screen can be made out among others. */
const NEAR = 0.6
/** The place card with its margins. */
const PLACE = 312
const NARROW = 640

export const mountMap: Mount = (el, ctx) => new MapView(el, ctx)

class MapView implements View {
  private l!: Layout
  private cam: Cam = { x: 0, y: 0, z: 1 }
  private win: Size = { w: 1, h: 1 }
  private dpr = 1
  private light = new Float32Array()
  private lifted: string | null = null
  private lift = 0
  private ways: Record<WayKind, Edge[]> = { walked: [], links: [], menu: [] }
  private lines: { walked: Way[]; links: Way[] | null; menu: Path2D[] | null } = { walked: [], links: null, menu: null }
  private mine: Way[] = []
  private badges: Badge[] = []
  private hot: Edge | null = null
  private lit: Set<string> | null = null

  /** Chosen, under the pointer, looked at for a moment, and reached with Tab. */
  private pin: string | null
  private under: string | null = null
  private hover: string | null = null
  private keyed: string | null = null
  private over: string | null = null
  private layers: Layers
  /** All of the map is in view and stays so when the window changes. */
  private whole = true
  /** It was, and only made room for the place card. */
  private shoved = false
  /** The area that was jumped to, until the map is moved by hand. */
  private jumped: string | null = null
  private device: string | null
  private full: boolean
  /** The screen whose picture is on its way to or from another view. */
  private absent: string | null = null

  private found: Hit[] | null = null
  private matches: Set<string> | null = null
  private changed: Set<string> | null = null
  private marks = new Map<string, { n: number; bad: boolean }>()

  private raf = 0
  private last = 0
  private moved = 0
  private born: number
  /** The plan before this one, as it was painted last. */
  private before: { of: HTMLCanvasElement; since: number } | null = null
  /** The lines come after the screens they join. */
  private linesFrom: number
  private flowFrom = -1e9
  private fly: { at: (t: number) => Cam; ms: number; from: number } | null = null
  private wheel: { z: number; x: number; y: number } | null = null
  private pointers = new Map<number, { x: number; y: number }>()
  private press: { x: number; y: number; moved: boolean; touch: boolean } | null = null
  private pressed: { id: string; at: number; x: number; y: number } | null = null
  private hoverTimer = 0
  private stillTimer = 0
  /** The place card waits for a second press. */
  private waits = 0
  private gone = new AbortController()

  private canvas = h('canvas', { class: 'map-canvas', 'aria-hidden': 'true' })
  private keys = h('div', { class: 'map-keys', role: 'group', 'aria-label': 'Screens. Arrow keys choose one, Enter opens it large, Escape lets go.' })
  private nil = h('div', { class: 'map-nil', hidden: true })
  private buttons = new Map<string, HTMLButtonElement>()
  private tab: HTMLButtonElement | null = null
  private root: HTMLElement
  private tint: Tints
  private pics: Pictures
  private painter: Painter
  private hud: ReturnType<typeof hud>
  private sizes: ResizeObserver

  constructor(private el: HTMLElement, private ctx: Ctx) {
    const was = kept.get(ctx)
    const first = !was && !calm()
    this.born = first ? performance.now() : -1e9
    this.linesFrom = this.born + 520
    this.device = ctx.state.device
    this.full = ctx.state.full
    this.pin = ctx.screen(ctx.state.at) ? ctx.state.at : null
    this.layers = was?.layers ?? { walked: true, links: false, menu: false, changed: true }
    this.note()
    this.hud = hud(ctx, {
      zoom: (by) => this.zoomBy(by),
      whole: () => this.showAll(),
      area: (id) => this.showArea(id),
      layer: (id, on) => this.setLayer(id, on),
      open: (id) => this.open(id),
      close: () => this.letGo(),
      show: (id) => this.goTo(id),
      heat: (e) => this.setHot(e),
      look: (x, y) => this.lookAt(x, y),
    })
    this.hud.layers(this.layers)
    this.root = h('div', { class: `map${hosted ? ' is-hosted' : ''}` }, h('h1', { class: 'unseen' }, `All screens of ${ctx.atlas.product}`), this.canvas, this.keys, this.nil, ...this.hud.parts)
    el.append(this.root)
    const small: Smalls = smalls.get(ctx) ?? new Map()
    smalls.set(ctx, small)
    this.pics = new Pictures(ctx.url, small, () => this.wake())
    this.tint = tints(this.root, ctx)
    this.painter = new Painter(this.canvas, this.pics, this.tint)
    this.measure()
    const again = was && was.device === this.device && was.full === this.full && (!(was.whole || was.shoved) || (was.win.w === this.win.w && was.win.h === this.win.h)) ? was : null
    this.relay(again?.l)
    if (again && !again.whole && !again.shoved) [this.cam, this.whole] = [again.cam, false]
    else this.cam = this.fitAll()
    this.pics.fit(this.fitAll().z * CARD * this.dpr)
    this.compare()
    this.find()
    this.refocus()
    if (this.pin) this.makeRoom(false)
    this.listen()
    this.watchRatio()
    this.sizes = new ResizeObserver(() => this.resized())
    this.sizes.observe(this.root)
    // Back from a large screen: the keyboard goes on where it was.
    if (was && this.pin) this.buttons.get(this.pin)?.focus({ preventScroll: true })
  }

  update(prev: State) {
    const s = this.ctx.state
    if (s.at !== prev.at) this.pin = this.ctx.screen(s.at) ? s.at : null
    if (s.device !== prev.device) this.changeDevice(s.device)
    else if (s.full !== prev.full) this.unfold()
    if (s.q !== prev.q || s.device !== prev.device) this.find()
    this.refocus()
    if (s.at === prev.at) return
    if (this.pin && s.device === prev.device) this.goTo(this.pin, true)
    else if (this.pin) this.makeRoom(true)
    else if (this.shoved) this.showAll()
  }

  without(id: string | null) {
    this.absent = id
    this.wake()
  }

  pictureOf(id: string): Seen | null {
    const c = this.l.byId.get(id)
    const { x, y, z } = this.cam
    const r = c && { x: (c.pic.x - x) * z, y: (c.pic.y - y) * z, w: c.pic.w * z, h: Math.min(c.pic.h, CARD - 2 * FRAME[c.kind].b) * z, round: (FRAME[c.kind].r - FRAME[c.kind].b) * z, rim: FRAME[c.kind].b * z }
    return r && r.x < this.win.w && r.y < this.win.h && r.x + r.w > 0 && r.y + r.h > 0 ? r : null
  }

  destroy() {
    kept.set(this.ctx, { l: this.l, full: this.full, cam: this.cam, whole: this.whole, shoved: this.shoved, device: this.device, win: this.win, layers: this.layers })
    this.gone.abort()
    this.sizes.disconnect()
    cancelAnimationFrame(this.raf)
    clearTimeout(this.hoverTimer)
    clearTimeout(this.stillTimer)
    clearTimeout(this.waits)
    this.pics.destroy()
  }

  // What is known about the screens

  private note() {
    for (const s of this.ctx.atlas.screens) {
      const open = this.ctx.findings(s.id).filter((f) => f.status === 'open' || f.status === 'partly')
      const rules = s.checks?.violations ?? []
      const bad = open.some((f) => f.severity === 'blocker' || f.severity === 'major') || rules.some((v) => v.impact === 'critical')
      if (open.length + rules.length) this.marks.set(s.id, { n: open.length + rules.length, bad })
    }
  }

  private compare() {
    const { compared } = this.ctx
    const read = () => {
      this.changed = compared && !compared.outdated ? new Set(compared.diff.screens.filter((s) => s.state !== 'same').map((s) => s.id)) : null
      this.hud.changed(this.changed && this.l.cards.filter((c) => this.changed!.has(c.id)).length)
      this.wake()
    }
    read()
    if (compared) this.gone.signal.addEventListener('abort', compared.onChange(read))
  }

  // The plan, and what is lit on it

  /** The part of the window that is for the map, with nothing chosen. */
  private free = (): Inset => ({ top: hosted ? 50 : 12, right: 12, bottom: 50, left: 12 })

  private relay(l?: Layout) {
    const i = this.free()
    this.l = l ?? layOut(this.ctx.atlas, this.device, { w: Math.max(80, this.win.w - i.left - i.right), h: Math.max(80, this.win.h - i.top - i.bottom) }, this.full)
    this.light = new Float32Array(this.l.cards.length).fill(1)
    this.under = this.hover = this.keyed = this.hot = this.lifted = null
    this.ways = sorted(this.ctx.atlas.edges, this.l)
    this.lines = { walked: this.ways.walked.map((e) => this.way(e, true)), links: null, menu: null }
    // On another device: the same screen there, if there is one.
    if (this.pin && !this.l.byId.has(this.pin)) this.pin = this.l.cards.find((c) => c.s.screen === this.ctx.screen(this.pin)?.screen)?.id ?? null
    this.label()
    this.hud.plan(this.l.regions, { walked: this.ways.walked.length, links: this.ways.links.length, menu: this.ways.menu.length }, this.l.cards.length)
    if (this.changed) this.hud.changed(this.l.cards.filter((c) => this.changed!.has(c.id)).length)
    this.hud.small.set(this.l, this.tint)
    this.nil.hidden = this.l.cards.length > 0
    if (!this.nil.hidden) this.nil.replaceChildren(this.empty())
  }

  /** An address may name a device without a screen, and then there is no switch to leave it by. */
  private empty(): HTMLElement {
    const { atlas } = this.ctx
    return this.device && atlas.screens.length
      ? nothing({ icon: 'map', title: 'No screens on this device', text: `Nothing was captured for ${atlas.devices[this.device]?.label ?? this.device}.`, actions: [button('Show all devices', () => this.ctx.go({ device: null }), { primary: true })] })
      : nothing({ icon: 'map', title: 'No screens yet', text: 'This capture has none.' })
  }

  /** The screens as buttons, for the keyboard and for who hears the map. */
  private label() {
    if (this.buttons.size === this.l.cards.length && this.l.cards.every((c) => this.buttons.has(c.id))) return
    const { devices } = this.ctx.atlas
    this.buttons.clear()
    this.keys.replaceChildren(...this.l.regions.map((r) => h('div', { role: 'group', 'aria-label': r.name }, ...r.groups.flatMap((g) => g.cells.flatMap((c) => c.cards)).map((c) => {
      const b = h('button', { class: 'map-key', type: 'button', tabindex: '-1', 'data-id': c.id }, `${c.s.title}, ${devices[c.s.device].label}`)
      this.buttons.set(c.id, b)
      return b
    }))))
    this.tab = null
    this.setTab(this.pin ?? this.l.cards[0]?.id ?? null)
  }

  private way = (e: Edge, out: boolean): Way => ({ e, out, curve: curve(this.l.byId.get(e.from)!, this.l.byId.get(e.to)!) })

  /** Hundreds of them: one path for all that leave a screen. */
  private menuPaths(): Path2D[] {
    const by = new Map<string, Path2D>()
    for (const e of this.ways.menu) {
      const p = by.get(e.from) ?? by.set(e.from, new Path2D()).get(e.from)!
      const { curve: c } = this.way(e, true)
      p.moveTo(c[0], c[1])
      p.bezierCurveTo(c[2], c[3], c[4], c[5], c[6], c[7])
    }
    return [...by.values()]
  }

  private get focus(): string | null {
    return this.pin ?? this.hover ?? this.keyed
  }

  private waysAt = (id: string): Ways => waysOf(id, this.l, this.ctx.outOf, this.ctx.into, this.layers.menu)

  private refocus() {
    const id = this.focus
    const ways = id ? this.waysAt(id) : null
    // Nothing pointed at, and a search that found buttons: those are what was asked for.
    const doors = !id ? (this.found ?? []).flatMap((x) => x.edge ?? []).filter((e) => this.l.byId.has(e.to)) : []
    this.mine = ways ? [...ways.outs.map((e) => this.way(e, true)), ...ways.ins.map((e) => this.way(e, false))] : doors.length <= FEW ? doors.map((e) => this.way(e, true)) : []
    this.hot = null
    this.lit = lit(id, ways ?? { outs: doors, ins: [] }, this.matches)
    // The same screen on the other devices is no other screen.
    if (id && this.lit) for (const c of this.l.byId.get(id)?.cell.cards ?? []) this.lit.add(c.id)
    this.flowFrom = performance.now()
    if (this.pin) this.hud.known()
    this.placeCard()
    this.wake()
  }

  private placeCard() {
    const id = this.waits ? null : this.pin
    this.hud.place(id, id ? this.waysAt(id) : null, id ? this.menuCount(id) : 0, id ? this.twins(id) : [])
  }

  private menuCount = (id: string) => this.ctx.outOf(id).filter((e) => e.global && e.from !== e.to && this.l.byId.has(e.to)).length
  private twins = (id: string) => this.l.byId.get(id)?.cell.cards.map((c) => c.s) ?? []

  /** `waits`: the first press of what may become a double click. All but the place card answers at once. */
  private setPin(id: string | null, waits = false) {
    clearTimeout(this.waits)
    this.waits = !waits ? 0 : window.setTimeout(() => {
      this.waits = 0
      this.placeCard()
      this.makeRoom(true)
    }, DOUBLE)
    this.pin = id
    this.ctx.note(id)
    this.hover = null
    if (id) this.setTab(id)
    this.refocus()
    if (!id && this.shoved) this.showAll()
  }

  /** From the card, which is gone after this: the screen itself takes the keyboard. */
  private letGo() {
    const id = this.pin
    this.setPin(null)
    if (id) this.buttons.get(id)?.focus({ preventScroll: true })
  }

  private setLayer(id: Layer, on: boolean) {
    this.layers = { ...this.layers, [id]: on }
    this.hud.layers(this.layers)
    if (on) this.linesFrom = Math.min(this.linesFrom, performance.now())
    this.refocus()
  }

  private setHot(e: Edge | null) {
    if (this.hot === e) return
    this.hot = e
    if (e) this.flowFrom = performance.now()
    this.wake()
  }

  private find() {
    this.found = this.ctx.hits(this.ctx.state.q)?.filter((x) => this.l.byId.has(x.screen.id)) ?? null
    this.matches = this.found && new Set(this.found.map((x) => x.screen.id))
  }

  private open(id: string) {
    clearTimeout(this.waits)
    this.ctx.open(id)
  }

  /** One plan becomes another in its place: screens that crossed the map to it would lie over each other on the way. */
  private depart() {
    if (calm()) return
    const { width, height } = this.canvas
    const of = Object.assign(document.createElement('canvas'), { width, height })
    of.getContext('2d')!.drawImage(this.canvas, 0, 0)
    this.before = { of, since: performance.now() }
  }

  private changeDevice(device: string | null) {
    this.device = device
    this.jumped = null
    this.fly = this.wheel = null
    this.depart()
    this.relay()
    this.cam = this.fitAll()
    this.whole = true
    this.shoved = false
    this.hud.update()
  }

  /** Every page in its whole height, or its first window: another plan, with what one looks at staying where it is. */
  private unfold() {
    const all = this.whole || this.shoved
    const from = this.fly ? this.fly.at(1) : this.cam
    const at = all ? null : (this.l.byId.get(this.pin ?? '') ?? this.middle(from))
    const [x, y] = at ? [(at.x - from.x) * from.z, (at.y - from.y) * from.z] : [0, 0]
    this.full = this.ctx.state.full
    this.jumped = null
    this.fly = this.wheel = null
    this.depart()
    this.relay()
    const c = at && this.l.byId.get(at.id)
    this.cam = this.fitAll()
    this.whole = !c
    this.shoved = false
    if (c) {
      const z = Math.max(from.z, this.cam.z)
      // Deep down in a page: its beginning is what both plans have.
      const i = this.inset()
      const top = Math.max(y, i.top + 40)
      const all = union(this.l.regions)
      // No empty ground above or beside the map, where the other plan had something.
      const within = (v: number, lo: number, hi: number) => (lo < hi ? clamp(v, lo, hi) : v)
      this.cam = this.held({
        z,
        x: within(c.x - x / z, all.x - i.left / z, all.x + all.w - (this.win.w - i.right) / z),
        y: within(c.y - top / z, all.y - i.top / z, all.y + all.h - (this.win.h - i.bottom) / z),
      })
    }
    this.hud.update()
    if (this.pin) this.makeRoom(false)
  }

  /** The screen nearest to the middle of the window. */
  private middle(cam: Cam): Card | null {
    const [x, y] = [cam.x + this.win.w / 2 / cam.z, cam.y + this.win.h / 2 / cam.z]
    const off = (v: number, lo: number, size: number) => Math.max(lo - v, 0, v - lo - size)
    let best: Card | null = null
    let least = Infinity
    for (const c of this.l.cards) {
      const d = Math.hypot(off(x, c.x, c.w), off(y, c.y, c.h))
      if (d < least) [best, least] = [c, d]
    }
    return best
  }

  // The camera

  private inset(): Inset {
    const free = this.free()
    if (!this.pin) return free
    if (this.win.w < NARROW) return { ...free, bottom: Math.min(this.win.h * 0.5, 320) + 12 }
    return this.hud.isLeft() ? { ...free, left: PLACE } : { ...free, right: PLACE }
  }

  private fitAll = () => fit({ x: 0, y: 0, w: this.l.w, h: this.l.h }, this.win, this.free())
  private held = (c: Cam) => keep(c, this.l, this.win)
  /** One pixel of the sharpest picture never covers more than BLOWN of the display. */
  private closest = () => Math.max(this.l.z * 1.5, Math.min(...this.units().map(([device, unit]) => (BLOWN * this.pics.sharp(device)) / (unit * this.dpr))))
  private units = () => [...new Map(this.l.cards.map((c) => [c.s.device, c.unit]))]

  private flyTo(to: Cam) {
    this.whole = this.shoved = false
    this.jumped = null
    this.wheel = null
    this.unpoint()
    if (calm()) {
      this.fly = null
      this.cam = to
    } else this.fly = { ...flight(this.cam, to, this.win), from: 0 }
    this.wake()
  }

  /** Nothing is pointed at while the map moves by itself. */
  private unpoint() {
    clearTimeout(this.hoverTimer)
    this.under = this.over = null
    this.hud.tip(null, null)
    if (this.hover) {
      this.hover = null
      this.refocus()
    }
  }

  private showAll() {
    const i = this.free()
    const now = (this.win.w - i.left - i.right) / (this.win.h - i.top - i.bottom)
    // Made for another window: the whole has a better plan now.
    if (Math.abs(this.l.w / this.l.h / now - 1) > 0.02) {
      this.depart()
      this.relay()
      this.fly = this.wheel = null
      this.cam = this.fitAll()
      this.refocus()
    } else this.flyTo(this.fitAll())
    this.whole = true
    this.shoved = false
  }

  private showArea(id: string) {
    const r = this.l.regions.find((x) => x.id === id)
    if (!r) return
    // The ways of a screen elsewhere would only leave this area grey.
    if (this.pin && this.l.byId.get(this.pin)?.cell.group.region !== r) this.setPin(null)
    const i = this.inset()
    // How much of it is room for its name depends on how close one gets.
    const seen = (z: number): Cam => {
      const { top } = headOf(this.l, r, z)
      return fit({ ...r, y: top, h: r.y + r.h - top }, this.win, { ...i, left: i.left + 4, right: i.right + 4 }, Math.min(1.6, this.closest()))
    }
    this.flyTo(seen(seen(this.l.z).z))
    this.jumped = id
  }

  private lookAt(x: number, y: number) {
    this.fly = this.wheel = null
    this.whole = this.shoved = false
    this.jumped = null
    this.cam = this.held({ z: this.cam.z, x: x - this.win.w / 2 / this.cam.z, y: y - this.win.h / 2 / this.cam.z })
    this.touchMap()
  }

  /** Marks a screen and brings it into view, no further than needed; `near` is for a search: close enough to see it. */
  private goTo(id: string, near = false) {
    const c = this.l.byId.get(id)
    if (!c) return
    if (this.pin !== id) this.setPin(id)
    if (!near || this.cam.z >= 0.5) return this.makeRoom(true)
    this.sideFor(c, this.around(c))
    this.flyTo(this.around(c))
  }

  /** A screen among the first it leads to, no larger than it is; alone where these lie too far away to be read. */
  private around(c: Card): Cam {
    const inset = this.inset()
    const seen = (cards: Card[], most: number) => fit(union(cards.map(startOf)), this.win, inset, Math.min(most, this.closest()))
    const targets = this.mine.filter((w) => w.out).slice(0, 3).map((w) => this.l.byId.get(w.e.to)!)
    const all = seen([c, ...targets], 1 / c.unit)
    return within(all.z >= NEAR ? all : seen([c], 1.2), this.l, this.win, inset)
  }

  /** The place card stands where it hides fewer of the screens it speaks of. */
  private sideFor(c: Card, cam: Cam) {
    const at = (r: Rect) => (r.x + r.w / 2 - cam.x) * cam.z
    const all = [c, c, ...this.mine.filter((w) => w.out).map((w) => this.l.byId.get(w.e.to)!)].map(at)
    const [left, right] = [all.filter((x) => x < PLACE).length, all.filter((x) => x > this.win.w - PLACE).length]
    if (left !== right) this.hud.side(right > left)
  }

  /** The chosen screen lies beside its card and not under it. */
  private makeRoom(moves: boolean) {
    const c = this.l.byId.get(this.pin ?? '')
    if (!c) return
    const from = this.fly ? this.fly.at(1) : this.cam
    this.sideFor(c, from)
    const box = this.l.full ? startOf(c) : boxOf(c)
    const inset = this.inset()
    // Somewhere down in a long page: it is in view, and nobody asked for its beginning.
    const [lo, hi] = [from.y + inset.top / from.z, from.y + (this.win.h - inset.bottom) / from.z]
    if (c.y < lo && c.y + c.h > lo + (hi - lo) * 0.25) [box.y, box.h] = [lo + 1, 1]
    const to = reveal(from, box, this.win, inset)
    if (Math.hypot(to.x - from.x, to.y - from.y) * to.z < 1) return
    const all = this.whole || this.shoved
    if (moves) this.flyTo(to)
    else [this.cam, this.whole] = [to, false]
    this.shoved = all
  }

  /** Around the chosen screen while its middle is in view, or it would be lost; otherwise around the middle of the window. */
  private zoomBy(by: number) {
    const i = this.inset()
    const [right, low] = [this.win.w - i.right, this.win.h - i.bottom]
    const from = this.fly ? this.fly.at(1) : this.cam
    const c = this.l.byId.get(this.pin ?? '')
    const r = c && startOf(c)
    let [x, y] = r ? [(r.x + r.w / 2 - from.x) * from.z, (r.y + r.h / 2 - from.y) * from.z] : [NaN, NaN]
    if (!(x >= i.left && x <= right && y >= i.top && y <= low)) [x, y] = [(i.left + right) / 2, (i.top + low) / 2]
    const z = clamp(from.z * by, 0, this.closest())
    if (z <= this.fitAll().z * 1.02) return this.showAll()
    this.flyTo(this.held(zoomAt(from, x, y, z)))
  }

  /** `glide`: the notch of a wheel is a step and not where a hand is, so it takes a moment. */
  private wheelTo(z: number, x: number, y: number, glide: boolean) {
    const all = this.fitAll().z
    if (z <= all * 1.001) {
      if (!this.whole) this.showAll()
      return
    }
    this.fly = null
    this.whole = this.shoved = false
    this.jumped = null
    this.wheel = { z: Math.min(z, this.closest()), x, y }
    if (!glide || calm()) {
      this.cam = this.held(zoomAt(this.cam, x, y, this.wheel.z))
      this.wheel = null
    }
    this.unpoint()
    this.touchMap()
  }

  /** The map is moving: what is loaded stays as sharp as it is, the rest follows when it stands. */
  private touchMap() {
    this.moved = performance.now()
    clearTimeout(this.stillTimer)
    this.stillTimer = window.setTimeout(() => this.wake(), 130)
    this.wake()
  }

  // Frames

  private wake() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (time: number) => {
    this.raf = 0
    // Between two frames things are set to `performance.now()`, which is a little later than the frame's own time.
    const now = Math.max(time, performance.now())
    const dt = this.last ? Math.min(now - this.last, 50) : 16
    this.last = now
    if (sharpness() !== this.dpr) this.measure()
    let busy = this.moveCamera(now, dt)
    if (this.brighten(dt)) busy = true
    const zooming = !!this.fly || !!this.wheel || this.pointers.size > 1 || now - this.moved < 90 && this.zoomed
    this.zoomed = zooming
    const still = !this.fly && !this.wheel && !this.press?.moved && now - this.moved > 120
    if (still) this.pics.fit(this.fitAll().z * CARD * this.dpr)
    const before = this.before && { of: this.before.of, alpha: 1 - (now - this.before.since) / MS.plan }
    if (before && before.alpha <= 0) this.before = null
    const lines = clamp((now - this.linesFrom) / 400, 0, 1)
    const runs = this.mine.length > 0 && !calm() ? clamp((now - this.flowFrom) / RUNS, 0, 1) : 1
    if (lines < 1 || runs < 1) busy = true
    const px = this.cam.z * this.dpr
    // Dragged by whole pixels of the display, so that nothing shimmers.
    const cam = zooming ? this.cam : { z: this.cam.z, x: Math.round(this.cam.x * px) / px, y: Math.round(this.cam.y * px) / px }
    if (this.layers.links) this.lines.links ??= this.ways.links.map((e) => this.way(e, true))
    if (this.layers.menu) this.lines.menu ??= this.menuPaths()
    const drawn = this.painter.draw({
      l: this.l, cam, win: this.win, dpr: this.dpr, now, born: this.born, still, zooming, before: this.before && before, light: this.light,
      lifted: this.lifted, lift: this.lift, absent: this.absent, ways: lines,
      walked: this.layers.walked ? this.lines.walked : [], links: (this.layers.links && this.lines.links) || [], menu: (this.layers.menu && this.lines.menu) || [],
      mine: this.mine, flow: flowed(runs), hot: this.hot, focus: this.l.byId.get(this.focus ?? '') ?? null, pinned: !!this.pin,
      over: this.over, matches: this.matches, changed: this.layers.changed ? this.changed : null, marks: this.marks, inset: this.inset(),
    })
    this.badges = drawn.badges
    this.furnish(cam)
    if (busy || drawn.more) this.wake()
    else this.last = 0
  }
  /** Whether the last frame was one of a zoom: pictures are asked for when it is over, not between two turns of a wheel. */
  private zoomed = false

  private moveCamera(now: number, dt: number): boolean {
    if (this.fly) {
      this.fly.from ||= now
      const t = (now - this.fly.from) / this.fly.ms
      this.cam = this.fly.at(t)
      if (t < 1) return true
      this.fly = null
      this.touchMap()
    } else if (this.wheel) {
      const w = this.wheel
      const near = Math.abs(Math.log(w.z / this.cam.z)) < 0.002
      const z = near ? w.z : this.cam.z * (w.z / this.cam.z) ** (1 - Math.exp(-dt / 38))
      this.cam = this.held(zoomAt(this.cam, w.x, w.y, z))
      this.moved = now
      if (!near) return true
      this.wheel = null
      this.touchMap()
    }
    return false
  }

  /** Light on the cards and the one that rises; whether that is still under way. */
  private brighten(dt: number): boolean {
    let busy = false
    const quiet = calm()
    const ease = quiet ? 1 : 1 - Math.exp(-dt / 65)
    const others = this.pin ? DIM.chosen : this.hover || this.keyed ? DIM.hover : DIM.found
    this.l.cards.forEach((c, i) => {
      const to = !this.lit || this.lit.has(c.id) || c.id === this.under ? 1 : others
      const d = to - this.light[i]
      if (Math.abs(d) < 0.01) this.light[i] = to
      else {
        this.light[i] += d * ease
        busy = true
      }
    })
    if (this.under && this.lifted !== this.under) [this.lifted, this.lift] = [this.under, 0]
    const up = this.under ? 1 : 0
    if (Math.abs(up - this.lift) < 0.02) this.lift = up
    else {
      this.lift += (up - this.lift) * (quiet ? 1 : 1 - Math.exp(-dt / 40))
      busy = true
    }
    return busy
  }

  /** What floats on the map follows it. */
  private furnish(cam: Cam) {
    const { win, l } = this
    const all = this.fitAll().z
    const id = this.here(all)
    const c = this.under && this.under !== this.pin ? l.byId.get(this.under) : null
    this.hud.where(id)
    this.hud.zoomed(cam.z <= all * 1.01 ? null : cam.z * (l.cards[0]?.unit ?? 0.2), cam.z > all * 1.25)
    if (cam.z > all * 1.25) this.hud.small.show({ x: cam.x, y: cam.y, w: win.w / cam.z, h: win.h / cam.z }, this.pin)
    if (c) this.hud.tip(c.s, this.tipWays, (c.x + c.w / 2 - cam.x) * cam.z, (c.y - cam.y) * cam.z, Math.min((c.y + c.h - cam.y) * cam.z, win.h - 92), this.free().top - 6)
    else this.hud.tip(null, null)
    this.placeKey()
  }
  private tipWays: Ways | null = null

  /** The area in the middle of the free part of the window; null when the view takes in several. */
  private here(all: number): string | null {
    if (this.jumped) return this.jumped
    if (this.cam.z < all * 1.5) return null
    const i = this.inset()
    const [x, y] = [this.cam.x + (this.win.w + i.left - i.right) / 2 / this.cam.z, this.cam.y + (this.win.h + i.top - i.bottom) / 2 / this.cam.z]
    return this.l.regions.find((r) => x >= r.x - 10 && x < r.x + r.w + 10 && y >= r.y - 10 && y < r.y + r.h + 10)?.id ?? null
  }

  // The window

  private measure() {
    const r = this.el.getBoundingClientRect()
    this.win = { w: Math.max(1, r.width), h: Math.max(1, r.height) }
    this.dpr = sharpness()
    this.painter.resize(this.win, this.dpr)
  }

  /** Another monitor, same size: no resize is reported. The question names today's ratio, so it is asked anew each time. */
  private watchRatio() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => {
      this.wake()
      this.watchRatio()
    }, { once: true, signal: this.gone.signal })
  }

  private resized() {
    const was = this.win
    this.measure()
    if (was.w !== this.win.w || was.h !== this.win.h) {
      if (this.whole || this.shoved) {
        this.fly = this.before = null
        this.relay()
        this.cam = this.fitAll()
        ;[this.whole, this.shoved] = [true, false]
        this.refocus()
        this.makeRoom(false)
      } else {
        // The middle stays the middle; the plan is made anew when the whole is asked for.
        this.cam = this.held({ z: this.cam.z, x: this.cam.x + (was.w - this.win.w) / 2 / this.cam.z, y: this.cam.y + (was.h - this.win.h) / 2 / this.cam.z })
      }
    }
    // At once: a resized canvas is black until it is drawn.
    cancelAnimationFrame(this.raf)
    this.frame(performance.now())
  }

  // Pointer, wheel, keys

  private listen() {
    const { canvas: c, root } = this
    const signal = this.gone.signal
    c.addEventListener('pointerdown', (e) => this.down(e), { signal })
    c.addEventListener('pointermove', (e) => this.move(e), { signal })
    c.addEventListener('pointerup', (e) => this.up(e), { signal })
    c.addEventListener('pointercancel', (e) => {
      this.pointers.delete(e.pointerId)
      this.press = null
    }, { signal })
    c.addEventListener('pointerleave', () => this.point(null), { signal })
    c.addEventListener('contextmenu', (e) => this.pointers.size && e.preventDefault(), { signal })
    // The card may have come up under the pointer between the two presses.
    root.addEventListener('dblclick', () => {
      if (this.pressed && performance.now() - this.pressed.at < 500) this.open(this.pressed.id)
      this.pressed = null
    }, { signal })
    // The second press would mark a word of what comes up under it.
    root.addEventListener('mousedown', (e) => e.detail > 1 && e.preventDefault(), { signal })
    // Not passive: the browser would zoom the page itself on a pinch.
    root.addEventListener('wheel', (e) => this.wheeled(e), { signal, passive: false })
    this.keys.addEventListener('focusin', (e) => this.keyFocus(e), { signal })
    this.keys.addEventListener('focusout', () => {
      if (!this.keyed) return
      this.keyed = null
      this.refocus()
    }, { signal })
    // Only assistive technology clicks these; a keyboard goes through `key`.
    this.keys.addEventListener('click', (e) => {
      const id = idOf(e.target)
      if (id) this.ctx.open(id)
    }, { signal })
    document.addEventListener('keydown', (e) => this.key(e), { signal })
    onTheme(() => {
      this.tint = tints(root, this.ctx)
      this.painter.restyle(this.tint)
      this.hud.small.set(this.l, this.tint)
      this.wake()
    }, signal)
  }

  private local(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private world = (p: { x: number; y: number }): [number, number] => [this.cam.x + p.x / this.cam.z, this.cam.y + p.y / this.cam.z]
  private hit = (p: { x: number; y: number }): Card | null => cardAt(this.l, ...this.world(p), 3 / this.cam.z)
  private badgeAt = (p: { x: number; y: number }) => this.badges.find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)

  private down(e: PointerEvent) {
    if (e.button > 1) return
    const p = this.local(e)
    this.canvas.setPointerCapture(e.pointerId)
    this.pointers.set(e.pointerId, p)
    this.fly = this.wheel = null
    this.press = this.pointers.size === 1 ? { ...p, moved: false, touch: e.pointerType !== 'mouse' } : { ...p, moved: true, touch: true }
  }

  private move(e: PointerEvent) {
    const p = this.local(e)
    const was = this.pointers.get(e.pointerId)
    if (!was) {
      if (e.pointerType === 'mouse') this.point(p)
      return
    }
    if (this.press && !this.press.moved) {
      if (Math.hypot(p.x - this.press.x, p.y - this.press.y) < (this.press.touch ? 9 : 4)) return
      this.press.moved = true
      this.canvas.style.cursor = 'grabbing'
      this.unpoint()
    }
    const others = [...this.pointers].filter(([id]) => id !== e.pointerId).map(([, q]) => q)
    this.pointers.set(e.pointerId, p)
    let cam = this.cam
    if (others.length) {
      const o = others[0]
      const by = Math.hypot(p.x - o.x, p.y - o.y) / Math.max(1, Math.hypot(was.x - o.x, was.y - o.y))
      cam = zoomAt(cam, (p.x + o.x) / 2, (p.y + o.y) / 2, clamp(cam.z * by, this.fitAll().z * 0.8, this.closest()))
      cam = { z: cam.z, x: cam.x - (p.x - was.x) / 2 / cam.z, y: cam.y - (p.y - was.y) / 2 / cam.z }
    } else cam = { z: cam.z, x: cam.x - (p.x - was.x) / cam.z, y: cam.y - (p.y - was.y) / cam.z }
    this.whole = this.shoved = false
    this.jumped = null
    this.cam = this.held(cam)
    this.touchMap()
  }

  private up(e: PointerEvent) {
    const p = this.local(e)
    if (!this.pointers.delete(e.pointerId)) return
    const press = this.press
    if (!this.pointers.size) this.press = null
    this.canvas.style.cursor = ''
    if (press && !press.moved) this.clicked(p, e.pointerType === 'mouse')
    else this.touchMap()
    if (e.pointerType === 'mouse' && !this.fly) this.point(p)
  }

  private clicked(p: { x: number; y: number }, mouse: boolean) {
    const now = performance.now()
    // The second press of a double click opens, also when the first one moved the map a little.
    const again = this.pressed && now - this.pressed.at < 420 && Math.hypot(p.x - this.pressed.x, p.y - this.pressed.y) < 8 ? this.pressed.id : null
    this.pressed = null
    if (again && again === this.pin) return this.open(again)
    const badge = this.badgeAt(p)
    if (badge) return this.goTo(badge.id)
    const c = this.hit(p)
    if (!c) {
      const head = headAt(this.l, ...this.world(p), this.cam.z)
      return head ? this.showArea(head.id) : this.setPin(null)
    }
    if (c.id === this.pin) return this.open(c.id)
    // Beside another one's card nothing comes up that was not there.
    const waits = mouse && !this.pin
    this.setPin(c.id, waits)
    this.buttons.get(c.id)?.focus({ preventScroll: true })
    this.pressed = { id: c.id, at: now, ...p }
    if (!waits) this.makeRoom(true)
  }

  /** The pointer is here, or nowhere on the map. */
  private point(p: { x: number; y: number } | null) {
    const badge = p && this.badgeAt(p)
    const c = !p ? null : badge ? (this.l.byId.get(badge.id) ?? null) : this.hit(p)
    const over = p && !c ? (headAt(this.l, ...this.world(p), this.cam.z)?.id ?? null) : null
    this.canvas.style.cursor = c ? 'pointer' : over ? 'zoom-in' : ''
    if (over !== this.over) {
      this.over = over
      this.wake()
    }
    const id = c?.id ?? null
    if (id === this.under) return
    this.under = id
    this.tipWays = id ? this.waysAt(id) : null
    this.wake()
    if (this.pin) return this.setHot((id && this.mine.find((w) => (w.out ? w.e.to : w.e.from) === id)?.e) || null)
    // Crossing the map on the way elsewhere should not make it flicker.
    clearTimeout(this.hoverTimer)
    this.hoverTimer = window.setTimeout(() => {
      if (id === this.hover || this.pin) return
      this.hover = id
      this.refocus()
    }, id ? (this.hover ? 45 : 80) : 130)
  }

  private wheeled(e: WheelEvent) {
    if ((e.target as Element).closest('.map-scrolls, .map-areas')) return
    e.preventDefault()
    const p = this.local(e)
    const notched = isNotched(e as WheelEvent & { wheelDeltaY?: number }, devicePixelRatio)
    if (e.ctrlKey || notched) {
      const lines = e.deltaMode === 1 ? 33 : 1
      const pinch = e.ctrlKey && !notched
      const by = Math.exp(-clamp(e.deltaY * lines, -240, 240) * (pinch ? 0.01 : 0.0022))
      return this.wheelTo((this.wheel?.z ?? this.cam.z) * by, p.x, p.y, !pinch)
    }
    this.fly = this.wheel = null
    this.whole = this.shoved = false
    this.jumped = null
    this.unpoint()
    this.cam = this.held({ z: this.cam.z, x: this.cam.x + e.deltaX / this.cam.z, y: this.cam.y + e.deltaY / this.cam.z })
    this.touchMap()
  }

  private key(e: KeyboardEvent) {
    if (this.ctx.state.view !== 'map' || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return
    const t = e.target as Element
    if (t.matches('input:not([type=checkbox]), textarea, select')) return
    const act = this.does(e.key, t)
    if (!act) return
    e.preventDefault()
    // Held down they would go through several views at once.
    if (!e.repeat || !ONCE.has(e.key)) act()
  }

  /** What a key does here; null for the ones the shell or the host may want. */
  private does(key: string, t: Element): (() => void) | null {
    if (key === '+' || key === '=') return () => this.zoomBy(1.6)
    if (key === '-') return () => this.zoomBy(1 / 1.6)
    if (key === '0') return () => this.showAll()
    if (key === 'Escape') return this.pin ? () => this.letGo() : !this.whole ? () => this.showAll() : null
    if (this.pin && key >= '1' && key <= String(NUMBERED)) {
      const to = this.mine.filter((w) => w.out)[Number(key) - 1]?.e.to
      return () => to && this.choose(to)
    }
    // What holds the map has the keyboard after a change of the view.
    if (!t.contains(this.root) && !this.keys.contains(t)) return null
    const from = this.l.byId.get(this.pin ?? idOf(t) ?? this.under ?? '') ?? null
    const first = this.l.cards[0]
    if (!first) return null
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key]
    if (dir) return () => this.choose((from ? (toward(this.l, from, dir[0], dir[1]) ?? from) : first).id)
    if (key === 'Home') return () => this.choose(first.id)
    if (key === 'End') return () => this.choose(this.l.cards.at(-1)!.id)
    if (key === ' ') return () => this.ctx.open((from ?? first).id)
    if (key === 'Enter' && from) return () => this.ctx.open(from.id)
    return null
  }

  // The screens as buttons: one stop for Tab, arrows move between them

  private choose(id: string) {
    this.setPin(id)
    this.buttons.get(id)?.focus({ preventScroll: true })
    this.makeRoom(true)
  }

  private setTab(id: string | null) {
    const b = id ? this.buttons.get(id) : null
    if (!b || b === this.tab) return
    this.tab?.setAttribute('tabindex', '-1')
    b.setAttribute('tabindex', '0')
    this.tab = b
  }

  private keyFocus(e: FocusEvent) {
    const b = e.target as HTMLElement
    this.setTab(idOf(b))
    this.wake()
    if (!b.matches(':focus-visible')) return
    this.keyed = idOf(b)
    this.refocus()
  }

  /** The button lies where its screen is, for the focus ring and for a magnifier. */
  private placeKey() {
    const b = document.activeElement
    const c = b && this.keys.contains(b) ? this.l.byId.get(idOf(b) ?? '') : null
    if (!c) return
    const s = (b as HTMLElement).style
    s.transform = `translate(${(c.x - this.cam.x) * this.cam.z}px, ${(c.y - this.cam.y) * this.cam.z}px)`
    s.width = `${c.w * this.cam.z}px`
    s.height = `${c.h * this.cam.z}px`
  }
}

/** How far the dashes have run after a part `t` of their time: evenly, and to a stop over the last of it. */
const flowed = (t: number) => {
  const slow = 0.75
  const run = Math.min(t, slow) + (t > slow ? (t - slow) - (t - slow) ** 2 / (2 * (1 - slow)) : 0)
  return run * RUNS * SPEED
}

const ONCE = new Set([' ', 'Enter', 'Escape'])

/** A screen with its name, and some air. */
const boxOf = (c: Card): Rect => ({ x: c.x - 14, y: c.y - 34, w: c.w + 28, h: c.h + CAP + 44 })
/** What of it is brought into view: of a long page, its beginning. */
const startOf = (c: Card): Rect => ({ ...boxOf(c), h: CARD + CAP + 44 })
const union = (all: Rect[]): Rect => {
  const [x, y] = [Math.min(...all.map((r) => r.x)), Math.min(...all.map((r) => r.y))]
  return { x, y, w: Math.max(...all.map((r) => r.x + r.w)) - x, h: Math.max(...all.map((r) => r.y + r.h)) - y }
}
const sharpness = () => Math.min(devicePixelRatio || 1, 2)
const idOf = (t: EventTarget | null): string | null => (t as HTMLElement | null)?.dataset?.id ?? null
