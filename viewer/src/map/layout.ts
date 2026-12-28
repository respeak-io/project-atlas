/**
 * Where everything lies. Every card shows the first window of its page at one height, so rows are straight
 * whatever the device. Areas are stacked in columns whose widths are chosen so that together they fill the window.
 */
import type { Atlas, Rect, Screen } from '../ctx'
import { type Kind, kindOf } from '../device'
import { clamp } from './camera'

/** World units. */
export const CARD = 180
/** Under a line of cards, for the names of its screens. */
export const CAP = 26
/**
 * What names need over the first group of an area and over a line. They do not shrink with the map, so how much
 * room they get depends on how small it is. `over`: the part of a band that is for the names of the screens, when
 * they stand above them; `under`: what is left free below a line.
 */
export interface Room { head: number; band: number; over: number; under: number }
/** How high a line of group names is at least, in pixels. */
export const NAMED = 13
/** On a map that is smaller than this the groups go without, for the sake of the screens. */
const SMALL = 0.18
const roomAt = (z: number, names: boolean, full: boolean): Room => {
  // Below a page of ten windows nobody would look for its name.
  const over = full ? OVER : 0
  return { head: clamp(21 + z * 38, 27, 60) / z, band: over + (names ? Math.max(44, (NAMED + 0.5) / z) : 26), over, under: full ? 22 : UNDER }
}
const PAD = 28
/** The name of an area on a map this small, in pixels. Its count needs `COUNT` more. */
export const nameSize = (z: number) => Math.round(clamp(11.5 + z * 14, 14, 24) * 2) / 2
export const padAt = (z: number) => Math.max(8, PAD * z)
export const COUNT = 26
/** How wide a letter of such a name is at most on average, as a part of its size: there is no font here to ask. */
const LETTER = 0.6
/** Between two areas. */
const SEA = 20
/** Under the names of the screens. */
const UNDER = CAP + 8
const OVER = 38
const FOOT = 14
const PAIR = 9
const GAP = 22
/** Between two groups in a line. */
const APART = 46
/** How much wider a gap may get to use up what a line leaves free. */
const LOOSE = 34
/** The same for the space under a line. */
const AIR = 40
/** Areas are not drawn higher than this times what is in them. */
const STRETCH = 1.12

/** The frame around a picture: its corner, and how thick it is. */
export const FRAME: Record<Kind, { r: number; b: number }> = {
  desktop: { r: 6, b: 0 }, phone: { r: 15, b: 3.5 }, tablet: { r: 11, b: 4 }, tv: { r: 7, b: 3 },
}

export interface Card extends Rect {
  id: string
  /** A piece of a long page: how far down it begins, in world units. */
  skip?: number
  s: Screen
  cell: Cell
  kind: Kind
  /** The picture inside the frame, and how many world units a CSS pixel of the page is in it. */
  pic: Rect
  unit: number
  /** The page goes on below what the card shows. */
  more: boolean
  /** Place in reading order. */
  n: number
}
export interface Cell extends Rect { title: string; cards: Card[]; group: Group }
/** One line of a group: the rule over its cards, and from the first one on its name. */
export interface Part extends Rect { first: boolean }
export interface Group { name: string; region: Region; cells: Cell[]; parts: Part[] }
export interface Region extends Rect { id: string; name: string; blurb: string; groups: Group[]; count: number }
export interface Layout {
  regions: Region[]
  cards: Card[]
  byId: Map<string, Card>
  w: number
  h: number
  /** The zoom at which all of it fills the window it was made for. */
  z: number
  room: Room
  /** Every page in its whole height. */
  full: boolean
}

interface Shot { s: Screen; kind: Kind; w: number; h: number; aspect: number }
interface Seed { id: string; name: string; blurb: string; groups: { name: string; label: number; cells: { shots: Shot[]; w: number; h: number }[] }[] }

/** `win`: the part of the window the whole map should fill. `most`: cards are not made larger than this, in pixels. */
export function layOut(atlas: Atlas, device: string | null, win: { w: number; h: number }, full = false, most = 340): Layout {
  const seeds = sow(atlas, device, full)
  const cap = most / CARD
  if (!seeds.length) return { regions: [], cards: [], byId: new Map(), w: win.w, h: win.h, z: 1, room: roomAt(1, true, full), full }
  let { plan, room } = balance(seeds, win, cap, true, full)
  if (plan.z < SMALL) ({ plan, room } = balance(seeds, win, cap, false, full))
  const z = Math.min(plan.z, cap)
  // A small atlas is not blown up: it keeps its own size and stands in the middle.
  const w = plan.z <= cap ? win.w / z : plan.w
  const h = Math.min(win.h / z, plan.h * STRETCH)
  const regions = grow(plan.columns, w, h, room)
  const [dx, dy] = [(win.w / z - w) / 2, (win.h / z - h) / 2]
  if (dx > 0.5 || dy > 0.5) for (const r of regions) shift(r, dx, dy)
  const cards = regions.flatMap((r) => r.groups.flatMap((g) => g.cells.flatMap((c) => c.cards)))
  cards.forEach((c, i) => (c.n = i))
  return { regions, cards, byId: new Map(cards.map((c) => [c.id, c])), w: win.w / z, h: win.h / z, z, room, full }
}

/** How small the map gets and how much room the names need depend on each other. */
function balance(seeds: Seed[], win: { w: number; h: number }, cap: number, names: boolean, full: boolean): { plan: Plan; room: Room } {
  let z = 0.25
  let room = roomAt(z, names, full)
  let plan = pack(seeds, win, room, z)
  for (let i = 0; i < 3; i++) {
    const next = Math.min(plan.z, cap)
    if (Math.abs(next / z - 1) < 0.04) break
    z = next
    plan = pack(seeds, win, (room = roomAt(z, names, full)), z)
  }
  return { plan, room }
}

function sow(atlas: Atlas, device: string | null, full: boolean): Seed[] {
  const order = Object.keys(atlas.devices)
  const kinds = new Map(order.map((id) => [id, kindOf(id, atlas.devices[id])]))
  return atlas.areas.flatMap((a) => {
    const groups = new Map<string, Map<string, Screen[]>>()
    for (const s of atlas.screens) {
      if (s.area !== a.id || (device && s.device !== device)) continue
      const g = groups.get(s.group) ?? groups.set(s.group, new Map()).get(s.group)!
      if (!g.get(s.screen)?.push(s)) g.set(s.screen, [s])
    }
    if (!groups.size) return []
    const shot = (s: Screen): Shot => {
      const d = atlas.devices[s.device]
      const kind = kinds.get(s.device)!
      const { b } = FRAME[kind]
      const aspect = d.width / d.height
      const w = (CARD - 2 * b) * aspect + 2 * b
      return { s, kind, aspect, w, h: full ? Math.max(CARD, ((w - 2 * b) * s.size.h) / s.size.w + 2 * b) : CARD }
    }
    return [{
      id: a.id, name: a.name, blurb: a.blurb,
      groups: [...groups].map(([name, screens]) => ({
        name, label: name.length * 16,
        cells: [...screens.values()].map((list) => {
          const shots = list.sort((x, y) => order.indexOf(x.device) - order.indexOf(y.device)).map(shot)
          return { shots, w: shots.reduce((n, x) => n + x.w, 0) + PAIR * (shots.length - 1), h: Math.max(...shots.map((x) => x.h)) }
        }),
      })),
    }]
  })
}

type Put = (group: number, cell: number, x: number, line: number) => void

/** Breaks an area into lines of at most `width`: how high each is, and how wide the widest. */
function flow(a: Seed, width: number, put?: Put): { lines: number[]; w: number } {
  const inner = width - PAD
  let x = PAD
  let line = 0
  let widest = 0
  const lines: number[] = []
  a.groups.forEach((g, i) => {
    const { cells } = g
    // A group begins where its name and its first two screens have room.
    const start = Math.max(g.label, cells.slice(0, 2).reduce((n, c, k) => n + c.w + (k ? GAP : 0), 0))
    if (x > PAD && x + start > inner) [x, line] = [PAD, line + 1]
    const [from, first] = [x, line]
    cells.forEach((c, k) => {
      if (k && x + c.w > inner) [x, line] = [PAD, line + 1]
      put?.(i, k, x, line)
      lines[line] = Math.max(lines[line] ?? 0, c.h)
      widest = Math.max(widest, x + c.w)
      x += c.w + GAP
    })
    if (line === first) x = Math.max(x, from + Math.min(g.label, inner - from) + GAP)
    x += APART - GAP
  })
  return { lines, w: widest + PAD }
}

const tall = (lines: number[], { head, band, under }: Room) => lines.reduce((n, h) => n + band + h + under, head + FOOT)

/** What an area is not narrower than: its name with the count, and two screens beside each other when it has more than two. */
function breadth(a: Seed, z: number): number {
  const cells = a.groups.flatMap((g) => g.cells.map((c) => c.w))
  const name = (a.name.length * LETTER * nameSize(z) + COUNT + 2 * padAt(z)) / z
  return Math.max(name, cells.length > 2 ? 2 * Math.max(...cells) + GAP + 2 * PAD : 0)
}

interface Block { seed: Seed; w: number }
/** From top to bottom; two areas in a row stand side by side. */
type Column = Block[][]
interface Plan { columns: { w: number; rows: Column }[]; w: number; h: number; z: number }

/**
 * Areas in their order, in columns; inside a column two neighbours may share a row. For a height the narrowest
 * arrangement is found exactly, and the height is the one at which the screens come out largest.
 */
function pack(seeds: Seed[], win: { w: number; h: number }, room: Room, z: number): Plan {
  const line = room.band + CARD + room.under
  const n = seeds.length
  const aspect = win.w / win.h
  const least = Math.max(300, ...seeds.flatMap((a) => a.groups.flatMap((g) => g.cells.map((c) => c.w + 2 * PAD))))
  const sum = seeds.reduce((s, a) => s + a.groups.reduce((q, g) => q + g.cells.reduce((p, c) => p + (c.w + GAP) * (line - CARD + c.h), 0), room.head * 900), 0)
  const N = 170
  const step = Math.max(24, (Math.sqrt(sum * aspect) * 1.5 - least) / N)
  const width = (k: number) => least + k * step
  const at = (w: number) => Math.min(N - 1, Math.floor((w - least) / step + 1e-6))
  // How high an area is at each width; and two side by side, parted so that both end as level as can be.
  const alone = seeds.map((a) => {
    // In a window that is narrower than a name, the name is cut.
    const from = Math.min(breadth(a, z), width(N - 1))
    return Array.from({ length: N }, (_, k) => (width(k) < from ? Infinity : tall(flow(a, width(k)).lines, room)))
  })
  const pairs = seeds.slice(1).map((_, i) => Array.from({ length: N }, (_, k) => {
    let best = { h: Infinity, left: 0 }
    for (let p = 0; p < k; p++) {
      const q = at(width(k) - SEA - width(p))
      if (q < 0) break
      const h = Math.max(alone[i][p], alone[i + 1][q])
      if (h < best.h) best = { h, left: p }
    }
    return best
  }))
  /** `stack[i][j][k]`: the height of the areas from i up to j in one column of width k. */
  const stack = seeds.map((_, i) => {
    const to: number[][] = []
    to[i] = Array(N).fill(-SEA)
    for (let j = i + 1; j <= n; j++) {
      to[j] = to[j - 1].map((h, k) => Math.min(h + SEA + alone[j - 1][k], j - 2 >= i ? to[j - 2][k] + SEA + pairs[j - 2][k].h : Infinity))
    }
    return to
  })
  /** The narrowest column that is not higher than `h`. Heights only fall as a column gets wider, but for a line or two. */
  const narrow = (heights: number[], h: number) => {
    if (heights[N - 1] > h) return -1
    let [lo, hi] = [0, N - 1]
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (heights[m] <= h) hi = m
      else lo = m + 1
    }
    return lo
  }
  let best: { z: number; w: number; h: number; cuts: { from: number; to: number; k: number }[] } | null = null
  let [lo, hi] = [line, Math.max(...stack[0][n].filter(Number.isFinite), line * 2) * 1.05]
  for (let t = 0; t < 26; t++) {
    const h = (lo + hi) / 2
    const till: { w: number; from: number; k: number }[] = [{ w: -SEA, from: 0, k: 0 }]
    for (let j = 1; j <= n; j++) {
      till[j] = { w: Infinity, from: 0, k: 0 }
      for (let i = 0; i < j; i++) {
        const k = narrow(stack[i][j], h)
        const w = k < 0 ? Infinity : till[i].w + SEA + width(k)
        if (w < till[j].w) till[j] = { w, from: i, k }
      }
    }
    const { w } = till[n]
    if (w < Infinity) {
      const z = Math.min(win.w / w, win.h / h)
      if (!best || z > best.z) {
        const cuts = []
        for (let j = n; j > 0; j = till[j].from) cuts.unshift({ from: till[j].from, to: j, k: till[j].k })
        best = { z, w, h, cuts }
      }
    }
    if (w / h > aspect) lo = h
    else hi = h
  }
  const columns = best!.cuts.map(({ from, to, k }) => {
    const rows: Column = []
    for (let j = to; j > from;) {
      if (Math.abs(stack[from][j - 1][k] + SEA + alone[j - 1][k] - stack[from][j][k]) < 1) rows.unshift([{ seed: seeds[--j], w: width(k) }])
      else {
        const left = width(pairs[j - 2][k].left)
        rows.unshift([{ seed: seeds[j - 2], w: left }, { seed: seeds[j - 1], w: width(k) - SEA - left }])
        j -= 2
      }
    }
    return { w: width(k), rows }
  })
  // As high as the highest column really is: the search may have asked for a little more.
  const h = Math.max(...best!.cuts.map(({ from, to, k }) => stack[from][to][k]))
  return { columns, w: best!.w, h, z: Math.min(win.w / best!.w, win.h / h) }
}

/** The plan at `w` by `h`: what is left over goes to the columns, then to the areas in them. */
function grow(columns: Plan['columns'], w: number, h: number, room: Room): Region[] {
  const seas = SEA * (columns.length - 1)
  const wider = (w - seas) / columns.reduce((n, c) => n + c.w, 0)
  const out: Region[] = []
  let x = 0
  for (const column of columns) {
    const wide = column.w * wider
    const rows = column.rows.map((row) => {
      const k = (wide - SEA * (row.length - 1)) / row.reduce((n, b) => n + b.w, 0)
      const blocks = row.map((b) => ({ seed: b.seed, w: b.w * k, lines: flow(b.seed, b.w * k).lines }))
      return { blocks, h: Math.max(...blocks.map((b) => tall(b.lines, room))) }
    })
    const used = rows.reduce((n, r) => n + r.h, SEA * (rows.length - 1))
    const higher = Math.max(0, h - used) / rows.reduce((n, r) => n + r.h, 0)
    let y = 0
    for (const row of rows) {
      const high = row.h * (1 + higher)
      let left = x
      for (const b of row.blocks) {
        out.push(settle(b.seed, { x: left, y, w: b.w, h: high }, b.lines, room))
        left += b.w + SEA
      }
      y += high + SEA
    }
    x += wide + SEA
  }
  return out
}

/** One area in its box, with everything in it. */
function settle(a: Seed, box: Rect, lines: number[], room: Room): Region {
  const { head, band, over, under } = room
  const region: Region = { id: a.id, name: a.name, blurb: a.blurb, groups: [], count: 0, ...box }
  const air = Math.min(AIR, Math.max(0, box.h - tall(lines, room)) / lines.length)
  const tops = lines.map((_, i) => lines.slice(0, i).reduce((n, h) => n + band + h + under + air, head + band))
  const cells: { cell: Cell; line: number; gap: number }[] = []
  const starts: { part: Part; line: number; cells: Cell[]; label: number }[] = []
  region.groups = a.groups.map((g) => ({ name: g.name, region, cells: [], parts: [] }))
  flow(a, box.w, (i, k, x, line) => {
    const seed = a.groups[i].cells[k]
    const group = region.groups[i]
    const cell: Cell = { title: seed.shots[0].s.title, cards: [], group, x, y: tops[line], w: seed.w, h: seed.h + (over ? 0 : CAP) }
    let left = x
    for (const shot of seed.shots) {
      cell.cards.push(card(shot, cell, left, cell.y, over > 0))
      left += shot.w + PAIR
      region.count++
    }
    const before = cells.at(-1)
    cells.push({ cell, line, gap: before?.line === line ? x - before.cell.x - before.cell.w : 0 })
    group.cells.push(cell)
    let start = starts.at(-1)
    if (!k || start!.line !== line) {
      starts.push((start = { part: { x, y: cell.y - band, w: 0, h: band, first: !k }, line, cells: [], label: k ? 0 : a.groups[i].label }))
      group.parts.push(start.part)
    }
    start!.cells.push(cell)
  })
  loosen(cells, lines.length, box.w - PAD)
  for (const [i, s] of starts.entries()) {
    const [first, last] = [s.cells[0], s.cells.at(-1)!]
    const next = starts[i + 1]?.line === s.line ? starts[i + 1].cells[0].x - GAP : box.w - PAD
    s.part.x = first.x
    // The last rule of a line runs to the edge: the lines end ragged, the area does not.
    s.part.w = starts[i + 1]?.line === s.line ? Math.min(next, Math.max(last.x + last.w, first.x + s.label)) - first.x : next - first.x
  }
  shift(region, box.x, box.y, false)
  return region
}

function card({ s, kind, w, h, aspect }: Shot, cell: Cell, x: number, y: number, full: boolean): Card {
  const { b } = FRAME[kind]
  const pic = { x: x + b, y: y + b, w: w - 2 * b, h: h - 2 * b }
  // A little longer than its window says nothing about a page: a fourth of a window more does.
  const more = !full && s.size.h > (s.size.w / aspect) * 1.25
  return { id: s.id, s, cell, kind, x, y, w, h, pic, unit: pic.w / s.size.w, more, n: 0 }
}

/** Spreads what a line leaves free over its gaps: first as much as every line can take, so that columns stay columns. */
function loosen(cells: { cell: Cell; line: number; gap: number }[], lines: number, edge: number) {
  const by = Array.from({ length: lines }, (_, l) => cells.filter((c) => c.line === l))
  const free = (l: typeof cells) => (l.length < 2 ? Infinity : (edge - l.at(-1)!.cell.x - l.at(-1)!.cell.w) / (l.length - 1))
  const all = Math.min(LOOSE, ...by.map(free))
  if (!(all > 0)) return
  for (const line of by) line.forEach(({ cell }, i) => {
    cell.x += all * i
    for (const c of cell.cards) {
      c.x += all * i
      c.pic.x += all * i
    }
  })
}

function shift(r: Region, dx: number, dy: number, self = true) {
  const move = (b: Rect) => {
    b.x += dx
    b.y += dy
  }
  if (self) move(r)
  for (const g of r.groups) {
    g.parts.forEach(move)
    for (const c of g.cells) {
      move(c)
      for (const k of c.cards) {
        move(k)
        move(k.pic)
      }
    }
  }
}

/** Where a box on the page lies on the map; null when it is below what the card shows. */
export function onCard(c: Card, r: Rect): Rect | null {
  const { pic, unit } = c
  const [x, y] = [Math.max(r.x * unit, 0), Math.max(r.y * unit, 0)]
  const [w, h] = [Math.min((r.x + r.w) * unit, pic.w) - x, Math.min((r.y + r.h) * unit, pic.h) - y]
  return w > 0 && h > 0 ? { x: pic.x + x, y: pic.y + y, w, h } : null
}

export function cardAt(l: Layout, x: number, y: number, slack = 0): Card | null {
  for (const c of l.cards) if (x >= c.x - slack && x <= c.x + c.w + slack && y >= c.y - slack && y <= c.y + c.h + slack) return c
  return null
}

export const labelSize = (z: number) => clamp(9.6 + z * 2.6, 10.5, 13)
/** How far above a line of cards its rule runs, and above that the names of its groups. In pixels. */
export const ruleAt = (z: number) => clamp(9 * z, 3, 9)
export const labelAt = (z: number) => clamp(5 * z, 3.5, 6)
export const named = (l: Layout, z: number) => (l.room.band - l.room.over) * z > NAMED * 0.95

/**
 * Where an area begins to be seen, and where its name stands, in world units. Its box has room for the name on a
 * small map; closer up that room would be a hole, so the area begins later and the name stays with its screens.
 */
export function headOf(l: Layout, r: Region, z: number): { top: number; name: number; low: number } {
  const { head, band, over } = l.room
  const label = named(l, z) ? ruleAt(z) + (r.groups[0]?.name ? labelAt(z) + labelSize(z) * 0.8 : 0) : 0
  const low = r.y + head + band - over - (label + clamp(5 + z * 6, 7, 14)) / z
  const name = Math.max(r.y + 6 / z, low - nameSize(z) / z)
  return { top: Math.max(r.y, name - clamp(6 + z * 8, 8, 16) / z), name, low }
}

/** The area whose name is under a point. */
export const headAt = (l: Layout, x: number, y: number, z = l.z): Region | null =>
  l.regions.find((r) => {
    if (x < r.x || x > r.x + r.w) return false
    const { top, low } = headOf(l, r, z)
    return y >= top && y <= low + 4 / z
  }) ?? null

/** How much of a long page is one picture when it is seen as sharp as it is. */
const PIECE = CARD
const pieces = new WeakMap<Card, Card[]>()
/** A long page in pieces: whole, its screenshot is larger than a graphics card takes. */
export function piecesOf(c: Card): Card[] {
  let all = pieces.get(c)
  if (!all) {
    all = Array.from({ length: Math.ceil(c.pic.h / PIECE) }, (_, i) => {
      const skip = i * PIECE
      return { ...c, id: `${c.id} ${i}`, skip, pic: { ...c.pic, y: c.pic.y + skip, h: Math.min(PIECE, c.pic.h - skip) } }
    })
    pieces.set(c, all)
  }
  return all
}

/** The next screen in a direction: near, and rather straight ahead than diagonal. */
export function toward(l: Layout, from: Card, dx: number, dy: number): Card | null {
  let best: Card | null = null
  let least = Infinity
  // Long pages of one line begin at one height, and that is what makes them a line.
  const mid = (c: Card) => [c.x + c.w / 2, c.y + CARD / 2]
  const [fx, fy] = mid(from)
  for (const c of l.cards) {
    if (c === from) continue
    const [x, y] = mid(c)
    const ahead = (x - fx) * dx + (y - fy) * dy
    if (ahead <= 1) continue
    const aside = Math.abs((x - fx) * dy) + Math.abs((y - fy) * dx)
    // Left and right stay in the row while there is one.
    const cost = ahead + aside * (dx ? 6 : 1.5)
    if (cost < least) [best, least] = [c, cost]
  }
  return best
}
