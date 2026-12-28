/** Paints the map: everything that moves is on one canvas, so a frame costs no layout. */
import type { Edge, Rect } from '../ctx'
import { PATHS } from '../icons'
import { easeOut } from '../motion'
import { type Cam, clamp, type Inset, type Size } from './camera'
import { type Card, CARD, type Cell, COUNT, FRAME, type Group, headOf, labelAt, labelSize, named, nameSize, type Layout, onCard, padAt, type Part, piecesOf, type Region, ruleAt } from './layout'
import { BEZEL, FULL, type Pictures, type Tier } from './pictures'
import { type Curve, pointAt, tip } from './route'
import type { Role, Tints } from './tints'
import { isWalk } from './ways'

export interface Way { e: Edge; curve: Curve; out: boolean }
/** A number on the map that can be pressed. */
export interface Badge extends Rect { id: string }

export interface Scene {
  l: Layout
  cam: Cam
  win: Size
  dpr: number
  now: number
  /** When the map was first seen; the areas come in one after the other. */
  born: number
  /** No gesture, no flight: time for sharp pictures. */
  still: boolean
  /** The zoom changes: no picture loaded for it now would fit for long. */
  zooming: boolean
  /** Another plan was here a moment ago: what it looked like, over this one as far as it is still seen. */
  before: { of: CanvasImageSource; alpha: number } | null
  /** Per card, 1 is as it is, less has stepped back. */
  light: Float32Array
  /** The card under the pointer, and how far it has risen. */
  lifted: string | null
  lift: number
  /** A card whose picture is not painted now, see `View.without`. */
  absent: string | null
  walked: Way[]
  links: Way[]
  menu: Path2D[]
  /** How visible those are, 0 to 1. */
  ways: number
  /** Out of and into the screen in question. */
  mine: Way[]
  /** How far the dashes have run, in pixels. */
  flow: number
  /** The one way the pointer is on. */
  hot: Edge | null
  focus: Card | null
  pinned: boolean
  /** The area whose name the pointer is on. */
  over: string | null
  matches: ReadonlySet<string> | null
  changed: ReadonlySet<string> | null
  marks: ReadonlyMap<string, { n: number; bad: boolean }>
  inset: Inset
}

/** As many targets have a number, and a key. */
export const NUMBERED = 9
const DASH = [7, 5]
/** The names of the screens show from here on. */
const TITLES = 0.46
const FADE = 260

export class Painter {
  private g: CanvasRenderingContext2D
  private fits = new Map<string, string[]>()
  private s!: Scene
  /** Something is still on its way: another frame is needed. */
  private more = false
  private sign = new Path2D(PATHS.triangleAlert)
  private arrow = new Path2D(PATHS.arrowDown)

  constructor(private canvas: HTMLCanvasElement, private pics: Pictures, private tint: Tints) {
    this.g = canvas.getContext('2d', { alpha: false })!
  }

  restyle(to: Tints) {
    this.tint = to
    this.fits.clear()
  }

  resize(win: Size, dpr: number) {
    this.canvas.width = Math.round(win.w * dpr)
    this.canvas.height = Math.round(win.h * dpr)
  }

  /** `more`: there is another frame to paint. `badges`: the numbers that can be pressed. */
  draw(s: Scene): { more: boolean; badges: Badge[] } {
    this.s = s
    this.more = false
    const { g } = this
    g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
    g.globalAlpha = 1
    g.imageSmoothingQuality = 'high'
    g.lineCap = g.lineJoin = 'round'
    g.fillStyle = this.tint.of.ground
    g.fillRect(0, 0, s.win.w, s.win.h)

    const regions = s.l.regions.filter((r) => this.seen(this.box(r), 20))
    regions.forEach((r) => this.region(r))
    this.pics.begin()
    const hush = 1 - 0.84 * (s.focus || s.matches ? 1 : 0)
    if (s.ways) this.lines(s.ways * hush)
    for (const r of regions) for (const group of r.groups) for (const c of group.cells) for (const card of c.cards) if (card !== s.focus && card.id !== s.absent) this.card(card)
    if (s.still) this.pics.rest(s.l.cards)
    const near = clamp((8 - s.cam.z) / 3, 0.25, 1)
    for (const w of s.mine) this.way(w, near, false)
    this.names(regions)
    for (const r of regions) this.regionName(r)
    // Where a line ends is what it says: its head lies over the names it passes behind.
    for (const w of s.mine) this.way(w, near, true)
    if (s.focus && s.focus.id !== s.absent) {
      this.card(s.focus)
      this.doors(s.focus)
    }
    const badges = s.pinned ? this.badges() : []
    if (s.before) {
      g.globalAlpha = s.before.alpha
      g.drawImage(s.before.of, 0, 0, s.win.w, s.win.h)
      g.globalAlpha = 1
      this.more = true
    }
    this.pics.end()
    return { more: this.more, badges }
  }

  // Places

  private at = (x: number, y: number): [number, number] => [(x - this.s.cam.x) * this.s.cam.z, (y - this.s.cam.y) * this.s.cam.z]

  private yOf = (y: number) => (y - this.s.cam.y) * this.s.cam.z

  /** Where something is, in pixels of the window. */
  private box(r: Rect): Rect {
    const { x, y, z } = this.s.cam
    return { x: (r.x - x) * z, y: (r.y - y) * z, w: r.w * z, h: r.h * z }
  }

  private seen = (r: Rect, more = 0) => r.x < this.s.win.w + more && r.x + r.w > -more && r.y < this.s.win.h + more && r.y + r.h > -more

  /** How far an area has come in, when the map is seen for the first time. */
  private entry(r: Region): number {
    const { s } = this
    const t = clamp((s.now - s.born - s.l.regions.indexOf(r) * 28) / 340, 0, 1)
    if (t < 1) this.more = true
    return easeOut(t)
  }

  /** On whole pixels of the display, or every line of text is smeared over two. */
  private snap = (v: number) => Math.round(v * this.s.dpr) / this.s.dpr

  // Areas

  private region(r: Region) {
    const { g, s, tint } = this
    const { x, y: from, w, h: all } = this.box(r)
    const y = this.yOf(headOf(s.l, r, s.cam.z).top)
    const h = from + all - y
    const come = this.entry(r)
    g.globalAlpha = come
    g.beginPath()
    g.roundRect(this.snap(x) + 0.5, this.snap(y + (1 - come) * 10) + 0.5, w - 1, h - 1, clamp(34 * s.cam.z, 6, 16))
    g.fillStyle = tint.area(r.id, 'fill')
    g.fill()
    g.strokeStyle = tint.area(r.id, s.over === r.id ? 'over' : 'edge')
    g.lineWidth = 1
    g.stroke()
    g.globalAlpha = 1
  }

  /** A name stays in sight as long as any of its area is. */
  private regionName(r: Region) {
    const { g, s, tint } = this
    const z = s.cam.z
    const b = this.box(r)
    const px = nameSize(z)
    const pad = padAt(z)
    const head = headOf(s.l, r, z)
    const top = this.yOf(head.name)
    const least = s.inset.top
    const [x, y] = [Math.max(b.x + pad, s.inset.left + 8), Math.max(top, least + 7)]
    if (y + px + 8 > b.y + b.h) return
    const stuck = y > top + 1
    const room = Math.min(b.x + b.w, s.win.w) - x - pad
    if (room < 34) return
    g.globalAlpha = this.entry(r)
    g.textBaseline = 'alphabetic'
    const line = y + px * 0.9
    g.font = `650 ${px}px ${tint.font}`
    const all = this.fitted(r.name, room - COUNT, 1)[0]
    // Where there is room for one of them, the name says more than the count.
    const name = all === r.name ? all : (this.fitted(r.name, room, 1)[0] ?? '')
    const wide = g.measureText(name).width
    const count = String(r.count)
    const small = `500 ${px * 0.62}px ${tint.font}`
    if (stuck) {
      g.beginPath()
      g.roundRect(x - 9, y - 6, wide + 26 + count.length * px * 0.36, px + 13, 8)
      g.fillStyle = tint.area(r.id, 'fill')
      g.fill()
      g.lineWidth = 1
      g.strokeStyle = tint.area(r.id, 'edge')
      g.stroke()
    }
    this.word(name, x, line, r, 'name', !stuck && (s.mine.length > 0 || y > top + 4))
    if (room - wide < 24 || name !== r.name) return void (g.globalAlpha = 1)
    g.font = small
    g.fillStyle = tint.area(r.id, 'group')
    g.fillText(count, x + wide + 7, line)
    const after = x + wide + 7 + g.measureText(count).width + 12
    if (!stuck && r.blurb && b.x + b.w - pad - after > 110) {
      const size = clamp(px * 0.66, 10.5, 13)
      g.font = `400 ${size}px ${tint.font}`
      g.fillText(this.fitted(r.blurb, b.x + b.w - pad - after, 1)[0] ?? '', after, line)
    }
    g.globalAlpha = 1
  }

  // Names

  private names(regions: Region[]) {
    const { s } = this
    const z = s.cam.z
    if (named(s.l, z)) for (const r of regions) for (const q of r.groups) for (const p of q.parts) this.groupName(q, p, this.entry(r))
    if (z > TITLES) for (const r of regions) for (const q of r.groups) for (const c of q.cells) this.title(c)
  }

  private groupName(q: Group, p: Part, alpha: number) {
    const { g, s, tint } = this
    const z = s.cam.z
    const [x, y] = this.at(p.x, p.y + p.h - s.l.room.over)
    if (!this.seen({ x, y: y - p.h * z, w: p.w * z, h: p.h * z })) return
    const line = this.snap(y - ruleAt(z))
    g.globalAlpha = alpha
    g.fillStyle = tint.area(q.region.id, 'rule')
    g.fillRect(x, line, p.w * z, 1)
    if (p.first && q.name) {
      const px = labelSize(z)
      g.font = `550 ${px}px ${tint.font}`
      g.textBaseline = 'alphabetic'
      this.word(this.fitted(q.name, p.w * z, 1)[0] ?? '', x, line - labelAt(z), q.region, 'group', true)
    }
    g.globalAlpha = 1
  }

  /** The names of the screens. One that has little width waits longer: a word and a half says nothing. */
  private title(c: Cell) {
    const { g, s, tint } = this
    const z = s.cam.z
    const come = clamp((z - (c.w < 150 ? 0.62 : TITLES)) / 0.02, 0, 1)
    const { full } = s.l
    const [x, y] = this.at(c.x, full ? c.y : c.y + CARD)
    if (!come || !this.seen({ x, y: full ? y - 40 : y, w: (c.w + 22) * z, h: 40 })) return
    const px = clamp(9 + z * 3.4, 10.5, 13.5)
    // Clear of the ring around a chosen screen.
    const gap = clamp(8 * z, 7, 11) + (c === s.focus?.cell ? 5 : 0)
    g.font = `500 ${px}px ${tint.font}`
    g.textBaseline = 'top'
    // A second line where the names of the groups below leave room for it.
    const lines = !full && 56 * z - gap > px * 2.6 ? 2 : 1
    // A long page has its name above it: below, one would have to go and look for it.
    const at = full ? y - clamp(6 * z, 5, 9) - (c === s.focus?.cell ? 3 : 0) - px : y + gap
    g.globalAlpha = come * (0.45 + 0.55 * Math.max(...c.cards.map((k) => s.light[k.n])))
    this.fitted(c.title, (c.w + 14) * z, lines).forEach((t, i) => this.word(t, x, at + i * px * 1.25, c.group.region, 'title', true))
    g.globalAlpha = 1
  }

  /** `rim`: a thin edge in the colour of the ground, for what a line may run behind. */
  private word(text: string, x: number, y: number, r: Region, role: Role | 'title', rim: boolean) {
    const { g, tint } = this
    if (rim) {
      g.strokeStyle = tint.area(r.id, 'fill')
      g.lineWidth = 4
      g.strokeText(text, x, y)
    }
    g.fillStyle = role === 'title' ? tint.of.quiet : tint.area(r.id, role)
    g.fillText(text, x, y)
  }

  // Cards

  private card(c: Card) {
    const { g, s, tint } = this
    let { x, y, w, h } = this.box(c)
    if (!this.seen({ x, y, w, h }, 12)) return
    const mine = c === s.focus
    const up = s.lifted === c.id ? s.lift : 0
    const k = h / c.h
    const need = k * CARD * s.dpr
    if (up) {
      const by = Math.min(w * 0.03, 5) * up
      ;[x, y, w, h] = [x - by, y - (by * h) / w, w + 2 * by, h + (2 * by * h) / w]
    } else if (!s.zooming) [x, y] = [this.snap(x), this.snap(y)]
    const come = this.entry(c.cell.group.region)
    const light = s.light[c.n] * come
    y += (1 - come) * 10
    const r = FRAME[c.kind].r * k
    const far = Math.hypot(x + w / 2 - s.win.w / 2, y + h / 2 - s.win.h / 2)
    // The original takes too long to load for something that passes by.
    const whole = c.h === CARD
    const most: Tier = s.zooming ? 2 : whole && s.still && this.seen({ x, y, w, h }) ? FULL : 3
    const pic = this.pics.get(c, need, far, most)
    const shown = pic ? clamp((s.now - pic.since) / FADE, 0, 1) : 0
    if (pic && shown < 1) this.more = true

    this.shadow(x, y, w, h, r, light * (mine ? 1.5 : 1), up)
    if (shown < 1 || c.s.size.h * c.unit < c.pic.h) this.blank(c, x, y, w, h, r, light)
    if (pic) {
      g.globalAlpha = light * shown
      if (pic.raw) this.framed(c, pic.bits, x, y, w, h)
      else {
        // At Fit the copy is as large as it is shown: pixel by pixel.
        const same = !up && Math.abs(pic.bits.height - h * s.dpr) < 1.01
        g.drawImage(pic.bits, x, y, same ? pic.bits.width / s.dpr : w, same ? pic.bits.height / s.dpr : h)
      }
      if (!whole && !s.zooming && this.pics.short(c)) this.pieces(c, x, y, k, light)
    } else if (this.pics.failed(c)) this.broken(x, y, w, Math.min(h, k * CARD), light)
    if (c.more && pic) this.below(c, x, y, w, h, r, light)
    if (!tint.dark || FRAME[c.kind].b) {
      g.globalAlpha = light * (tint.dark ? 0.2 : 0.14)
      g.strokeStyle = tint.dark ? '#fff' : '#000'
      g.lineWidth = 1
      g.beginPath()
      g.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r)
      g.stroke()
    }
    const mark = s.marks.get(c.id)
    if (mark && k * CARD > 230) this.mark(x + w - FRAME[c.kind].b * k, y + FRAME[c.kind].b * k, mark, light)
    if (s.changed?.has(c.id)) this.dot(x + w - 1, y + 1, light)
    if (mine || (s.hot && this.isHot(c.id))) this.ring(x, y, w, h, r, mine && s.pinned ? 2.5 : 2)
    g.globalAlpha = 1
  }

  private isHot = (id: string) => id === this.s.hot!.to || id === this.s.hot!.from

  /** Two soft layers: a blur would cost far more. */
  private shadow(x: number, y: number, w: number, h: number, r: number, light: number, up: number) {
    const { g } = this
    g.globalAlpha = Math.min(1, light * (this.tint.dark ? 0.3 : 0.07))
    g.fillStyle = '#000'
    g.beginPath()
    g.roundRect(x - 1, y + 1.5, w + 2, h + 1.5, r + 1)
    g.fill()
    if (h <= 40) return
    g.beginPath()
    g.roundRect(x - 2, y + 3, w + 4, h + 4 + up * 4, r + 2)
    g.fill()
  }

  /** Where the picture will be, so that nothing moves when it comes. */
  private blank(c: Card, x: number, y: number, w: number, h: number, r: number, light: number) {
    const { g, tint } = this
    g.globalAlpha = light * 0.7
    g.fillStyle = tint.area(c.cell.group.region.id, 'edge')
    g.beginPath()
    g.roundRect(x, y, w, h, r)
    g.fill()
  }

  private broken(x: number, y: number, w: number, h: number, light: number) {
    const { g, s, tint } = this
    const size = clamp(Math.min(w, h) * 0.36, 10, 28)
    g.save()
    g.globalAlpha = light
    g.translate(x + (w - size) / 2, y + (h - size) / 2)
    g.scale(size / 24, size / 24)
    g.strokeStyle = tint.of.quiet
    g.lineWidth = 2
    g.stroke(this.sign)
    g.restore()
    g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
  }

  /** A large picture has no frame of its own. */
  private framed(c: Card, bits: ImageBitmap, x: number, y: number, w: number, h: number) {
    const { g } = this
    const k = h / c.h
    const { r, b } = FRAME[c.kind]
    if (b) {
      g.fillStyle = BEZEL
      g.beginPath()
      g.roundRect(x, y, w, h, r * k)
      g.fill()
    }
    const [px, py] = b ? [this.snap(x + b * k), this.snap(y + b * k)] : [x, y]
    g.save()
    g.beginPath()
    g.roundRect(px, py, c.pic.w * k, c.pic.h * k, Math.max(0, r - b) * k)
    g.clip()
    g.drawImage(bits, px, py, c.pic.w * k, c.pic.h * k)
    g.restore()
  }

  /** What is seen of a long page, from its screenshot: over the thumbnail, piece by piece. */
  private pieces(c: Card, x: number, y: number, k: number, light: number) {
    const { g, s } = this
    const { r, b } = FRAME[c.kind]
    const [px, py, w] = [x + b * k, y + b * k, c.pic.w * k]
    const parts = piecesOf(c).map((p) => ({ p, top: py + p.skip! * k, end: py + (p.skip! + p.pic.h) * k })).filter((q) => this.seen({ x: px, y: q.top, w, h: q.end - q.top }))
    g.save()
    g.beginPath()
    g.roundRect(px, py, w, c.pic.h * k, Math.max(0, r - b) * k)
    g.clip()
    for (const { p, top, end } of parts) {
      const pic = this.pics.piece(p, Math.hypot(px + w / 2 - s.win.w / 2, (top + end) / 2 - s.win.h / 2), s.still)
      if (!pic) continue
      const shown = clamp((s.now - pic.since) / FADE, 0, 1)
      if (shown < 1) this.more = true
      g.globalAlpha = light * shown
      const [y0, y1] = [this.snap(top), this.snap(end)]
      g.drawImage(pic.bits, px, y0, w, y1 - y0)
    }
    g.restore()
  }

  private fades = new Map<string, CanvasGradient>()
  /** From nothing to a colour, over a height of 1. */
  private fade(to: string): CanvasGradient {
    let f = this.fades.get(to)
    if (!f) {
      this.fades.set(to, (f = this.g.createLinearGradient(0, 0, 0, 1)))
      for (const [at, much] of [[0, 0], [0.6, 40], [1, 85]]) f.addColorStop(at, `color-mix(in srgb, ${to} ${much}%, transparent)`)
    }
    return f
  }

  /** The page goes on: it runs out into the ground of its area, and close up it says so. */
  private below(c: Card, x: number, y: number, w: number, h: number, r: number, light: number) {
    const { g, s, tint } = this
    const b = FRAME[c.kind].b * (h / c.h)
    const deep = clamp(h * 0.13, 5, 56)
    const low = y + h - b
    const to = b ? BEZEL : tint.area(c.cell.group.region.id, 'fill')
    g.globalAlpha = light
    g.beginPath()
    const round = Math.max(0, r - b)
    g.roundRect(x + b - (b ? 0 : 0.5), low - deep, w - 2 * b + (b ? 0 : 1), deep + (b ? 0 : 0.5), [0, 0, round, round])
    // The path stays where it is; only the fade is stretched to its height.
    g.save()
    g.translate(0, low - deep)
    g.scale(1, deep)
    g.fillStyle = this.fade(to)
    g.fill()
    g.restore()
    if (h < 250 || w < 120) return
    const text = 'Continues'
    g.font = `600 11px ${tint.font}`
    const wide = g.measureText(text).width + 32
    const [left, top] = [this.snap(x + (w - wide) / 2), this.snap(low - 32)]
    g.fillStyle = tint.of.raised
    g.strokeStyle = tint.of['line-strong']
    g.lineWidth = 1
    g.beginPath()
    g.roundRect(left, top, wide, 22, 11)
    g.fill()
    g.stroke()
    g.save()
    g.translate(left + 9, top + 5)
    g.scale(0.5, 0.5)
    g.strokeStyle = tint.of.quiet
    g.lineWidth = 2.4
    g.stroke(this.arrow)
    g.restore()
    g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
    g.fillStyle = tint.of.ink
    g.textBaseline = 'middle'
    g.fillText(text, left + 24, top + 11.5)
  }

  /** This screen looks different from the earlier capture. */
  private dot(x: number, y: number, light: number) {
    const { g, s, tint } = this
    g.globalAlpha = Math.min(1, light + 0.15)
    g.beginPath()
    g.arc(x, y, clamp(2.6 + s.cam.z * 3, 3.4, 5), 0, 7)
    g.fillStyle = tint.of.warn
    g.fill()
    g.strokeStyle = tint.of.ground
    g.lineWidth = 1.5
    g.stroke()
  }

  /** How many findings there are. */
  private mark(right: number, y: number, m: { n: number; bad: boolean }, light: number) {
    const { g, tint } = this
    const text = String(m.n)
    g.font = `600 11px ${tint.font}`
    const w = g.measureText(text).width + 21
    g.globalAlpha = light
    g.fillStyle = tint.of.raised
    g.strokeStyle = tint.of['line-strong']
    g.lineWidth = 1
    g.beginPath()
    g.roundRect(right - w - 7, y + 7, w, 18, 9)
    g.fill()
    g.stroke()
    g.fillStyle = m.bad ? tint.of.bad : tint.of.warn
    g.beginPath()
    g.arc(right - w + 2, y + 16, 3, 0, 7)
    g.fill()
    g.fillStyle = tint.of.ink
    g.textBaseline = 'middle'
    g.fillText(text, right - w + 9, y + 16.5)
  }

  private ring(x: number, y: number, w: number, h: number, r: number, width: number) {
    const { g } = this
    const o = 1.25 + width / 2
    g.globalAlpha = 1
    g.strokeStyle = this.tint.of.route
    g.lineWidth = width
    g.beginPath()
    g.roundRect(x - o, y - o, w + 2 * o, h + 2 * o, r + o)
    g.stroke()
  }

  // Ways

  /** What is seen at rest: behind the screens. */
  private lines(alpha: number) {
    const { g, s, tint } = this
    const { z } = s.cam
    if (s.menu.length) {
      g.save()
      g.translate(-s.cam.x * z, -s.cam.y * z)
      g.scale(z, z)
      g.globalAlpha = (tint.dark ? 0.09 : 0.11) * alpha
      g.strokeStyle = tint.of.quiet
      g.lineWidth = 0.7 / z
      for (const p of s.menu) g.stroke(p)
      g.restore()
    }
    for (const w of s.links) this.stroke(w.curve, tint.of.quiet, 1, 0.4 * alpha, 4)
    for (const w of s.walked) this.stroke(w.curve, tint.of.route, clamp(1 + z * 0.8, 1.25, 2), 0.8 * alpha, clamp(3.5 + z * 3, 4, 7))
  }

  /** `heads`: only the heads, for a second time over everything. */
  private way({ e, curve, out }: Way, near: number, heads: boolean) {
    const { s, tint } = this
    const alpha = (out ? 1 : 0.75) * near * (s.hot && s.hot !== e ? 0.22 : 1)
    const width = out ? (isWalk(e) ? 2.25 : 1.6) : 1.25
    this.stroke(curve, out ? tint.of.route : tint.of.quiet, width, alpha, 6.5, out ? { dash: true, heads } : { heads })
  }

  private stroke(c: Curve, colour: string, width: number, alpha: number, head: number, { dash = false, heads = false } = {}) {
    const { g, s } = this
    const p = c.map((v, i) => (i % 2 ? (v - s.cam.y) * s.cam.z : (v - s.cam.x) * s.cam.z)) as Curve
    if (Math.max(p[0], p[2], p[4], p[6]) < 0 || Math.min(p[0], p[2], p[4], p[6]) > s.win.w || Math.max(p[1], p[3], p[5], p[7]) < 0 || Math.min(p[1], p[3], p[5], p[7]) > s.win.h) return
    const end = tip(p, 3.5)
    g.globalAlpha = alpha
    g.strokeStyle = g.fillStyle = colour
    if (!heads) {
      g.lineWidth = width
      if (dash) {
        g.setLineDash(DASH)
        g.lineDashOffset = -s.flow
      }
      g.beginPath()
      g.moveTo(p[0], p[1])
      g.bezierCurveTo(p[2], p[3], p[4], p[5], end.x - Math.cos(end.angle) * head * 0.8, end.y - Math.sin(end.angle) * head * 0.8)
      g.stroke()
      if (dash) {
        g.setLineDash([])
        g.beginPath()
        g.arc(p[0], p[1], 2.5, 0, 7)
        g.fill()
      }
    }
    g.beginPath()
    g.moveTo(end.x, end.y)
    for (const side of [-0.48, 0.48]) g.lineTo(end.x - Math.cos(end.angle + side) * head * 1.35, end.y - Math.sin(end.angle + side) * head * 1.35)
    g.closePath()
    g.fill()
    g.globalAlpha = 1
  }

  /** On the screen in question: the buttons its ways begin at, as soon as they are large enough to be one. */
  private doors(c: Card) {
    const { g, s, tint } = this
    const { z } = s.cam
    s.mine.filter((w) => w.out).forEach((w, i) => {
      const r = w.e.rect && onCard(c, w.e.rect)
      if (!r || r.w * z < 9 || r.h * z < 5) return
      const [x, y] = this.at(r.x, r.y)
      g.globalAlpha = s.hot && s.hot !== w.e ? 0.3 : 1
      g.strokeStyle = tint.of.route
      g.lineWidth = 1.5
      g.beginPath()
      g.roundRect(x - 2, y - 2, r.w * z + 4, r.h * z + 4, 4)
      g.stroke()
      if (s.pinned && i < NUMBERED && r.h * z > 12) this.number(x - 2, y - 2, i + 1, 7.5)
    })
    g.globalAlpha = 1
  }

  /** The numbers of the place card, at the screens they mean. One out of view stands where its line leaves. */
  private badges(): Badge[] {
    const { g, s } = this
    const { inset, win } = s
    const free = { x: inset.left, y: inset.top, r: win.w - inset.right, b: win.h - inset.bottom }
    const inside = (x: number, y: number, by = 0) => x >= free.x - by && x <= free.r + by && y >= free.y - by && y <= free.b + by
    const out: Badge[] = []
    s.mine.filter((w) => w.out).slice(0, NUMBERED).forEach((w, i) => {
      const c = s.l.byId.get(w.e.to)!
      let [x, y] = this.at(c.x, c.y)
      y += Math.min(11.5, (c.h * s.cam.z) / 2)
      if (!inside(x, y, 10)) {
        let at: [number, number] | null = null
        for (let t = 40; t >= 0 && !at; t--) {
          const p = this.at(...pointAt(w.curve, t / 40))
          if (inside(p[0], p[1], -12)) at = p
        }
        if (!at) return
        ;[x, y] = at
      }
      // Two that leave at the same place stand beside each other.
      while (out.some((o) => Math.hypot(o.x + o.w / 2 - x, o.y + o.h / 2 - y) < 18)) y += 20
      const r = s.hot === w.e ? 10 : 8.5
      g.globalAlpha = 1
      this.number(x, y, i + 1, r)
      out.push({ id: w.e.to, x: x - 11, y: y - 11, w: 22, h: 22 })
    })
    return out
  }

  private number(x: number, y: number, n: number, r: number) {
    const { g, tint } = this
    g.fillStyle = tint.of.ground
    g.beginPath()
    g.arc(x, y, r + 1.5, 0, 7)
    g.fill()
    g.fillStyle = tint.of.route
    g.beginPath()
    g.arc(x, y, r, 0, 7)
    g.fill()
    g.fillStyle = tint.of.on
    g.font = `700 ${r + 1.5}px ${tint.font}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(String(n), x, y + 0.5)
    g.textAlign = 'left'
  }

  /** Text in at most `lines` lines of `width`, cut with an ellipsis. In the font that is set. */
  private fitted(text: string, width: number, lines: number): string[] {
    const w = Math.floor(width / 4) * 4
    const key = `${this.g.font}|${w}|${lines}|${text}`
    let out = this.fits.get(key)
    if (!out) {
      if (this.fits.size > 6000) this.fits.clear()
      this.fits.set(key, (out = wrap(text, w, lines, (t) => this.g.measureText(t).width)))
    }
    return out
  }
}

export function wrap(text: string, width: number, lines: number, measure: (t: string) => number): string[] {
  const out: string[] = []
  let rest = text.replace(/\s+/g, ' ').trim()
  while (rest && out.length < lines) {
    if (measure(rest) <= width) return [...out, rest]
    const last = out.length === lines - 1
    let [lo, hi] = [0, rest.length]
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (measure(last ? `${rest.slice(0, mid)}…` : rest.slice(0, mid)) <= width) lo = mid
      else hi = mid - 1
    }
    if (last) return lo ? [...out, `${rest.slice(0, lo).trimEnd()}…`] : out
    const space = rest.lastIndexOf(' ', lo)
    // A word longer than the line is broken by the ellipsis, never in the middle without one.
    if (space <= 0) return lo > 1 ? [...out, `${rest.slice(0, lo - 1).trimEnd()}…`] : out
    out.push(rest.slice(0, space))
    rest = rest.slice(space + 1)
  }
  return out
}
