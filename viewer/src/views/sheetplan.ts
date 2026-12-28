/** Where everything lies on the sheet: rows of equal height that fill the width, like lines of set text. No DOM. */
import type { Area, Device, Rect, Screen } from '../ctx'
import type { Stop } from './walk'

export interface Print extends Rect { s: Screen }
/** `text`: where its name stands. */
export interface Cell extends Rect { stop: Stop; prints: Print[]; text: number }
export interface Label extends Rect { text: string }
export interface Territory { area: Area; count: number; y: number; h: number }
export interface Plan { territories: Territory[]; labels: Label[]; cells: Cell[]; h: number }

export interface Measures {
  width: number
  /** How high a picture should be; a row grows or shrinks a little to end at the edge. */
  high: number
  /** How wide the name of a group is. */
  name(text: string): number
  /** Every page in its whole height: the names then stand above, where a row has one edge. */
  full?: boolean
}

const BETWEEN = 18
const GROUPS = 32
const PAIR = 6
/** Bands: an area's name, a group's name over its row, the title below a picture. */
const HEAD = 46
const LABEL = 22
const CAPTION = 40
const ROWS = 12
const AREAS = 30
const [LEAST, MOST] = [0.84, 1.28]

/** Of the window and not of the page: a short page leaves its place empty, or a row would not be even. */
const shapeOf = (s: Screen, devices: Record<string, Device>) => devices[s.device].width / devices[s.device].height

interface Item { stop: Stop; on: { s: Screen; shape: number }[]; lead: number; group: string | null }
interface Row { items: Item[]; /** With all gaps, at the wanted height. */ w: number; /** Where the last group's name ends. */ named: number; label: boolean }

/** `device`: only its pictures. */
export function planSheet(stops: readonly Stop[], areas: readonly Area[], devices: Record<string, Device>, device: string | null, m: Measures): Plan {
  const plan: Plan = { territories: [], labels: [], cells: [], h: 0 }
  let y = 0
  for (const area of areas) {
    const mine = stops.filter((s) => s.area === area.id)
    if (!mine.length) continue
    const top = y
    y += HEAD
    const rows = rowsOf(mine, devices, device, m)
    rows.forEach((row, i) => (y = lay(plan, row, y, m, i === rows.length - 1) + ROWS))
    y += AREAS - ROWS
    plan.territories.push({ area, count: plan.cells.reduce((n, c) => n + (c.stop.area === area.id ? c.prints.length : 0), 0), y: top, h: y - top - AREAS })
  }
  plan.h = Math.max(0, y - AREAS + ROWS)
  return plan
}

const pictures = (i: Item) => i.on.reduce((n, p) => n + p.shape, 0)

function rowsOf(stops: readonly Stop[], devices: Record<string, Device>, device: string | null, { width, high, name }: Measures): Row[] {
  const rows: Row[] = []
  let row: Row = { items: [], w: 0, named: 0, label: false }
  let group: string | null = null
  for (const stop of stops) {
    const first = stop.group !== group
    group = stop.group
    const on = stop.on.filter((s) => !device || s.device === device).map((s) => ({ s, shape: shapeOf(s, devices) }))
    const item: Item = { stop, on, lead: 0, group: first ? stop.group : null }
    const w = pictures(item) * high + PAIR * (on.length - 1)
    const lead = () => (row.items.length ? Math.max(first ? GROUPS : BETWEEN, first ? row.named + 14 - row.w : 0) : 0)
    // One more goes in as long as the row has to shrink only a little for it.
    const wide = [...row.items, item].reduce((n, i) => n + pictures(i), 0) * high
    const over = row.w + lead() + w - width
    if (row.items.length && over > 0.5 && (wide - over) / wide < LEAST) {
      rows.push(row)
      row = { items: [], w: 0, named: 0, label: false }
    }
    item.lead = lead()
    if (first) {
      row.named = row.w + item.lead + name(stop.group)
      row.label = true
    }
    row.w += item.lead + w
    row.items.push(item)
  }
  if (row.items.length) rows.push(row)
  return rows
}

/** Puts one row down and says where the next one may begin. */
function lay(plan: Plan, row: Row, y: number, { width, high, full }: Measures, last: boolean): number {
  const wide = row.items.reduce((n, i) => n + pictures(i), 0) * high
  const free = width - row.w
  // The last row of an area is not pulled apart for a picture or two.
  const by = free < 0 ? 1 + free / wide : last && row.w < width * 0.8 ? 1 : Math.min(MOST, 1 + free / wide)
  const h = high * by
  const rest = width - row.w - wide * (by - 1)
  const air = !last && row.items.length > 1 && rest < width * 0.16 ? Math.max(0, rest / (row.items.length - 1)) : 0
  const top = y + (row.label ? LABEL : 0) + (full ? CAPTION : 0)
  const above = CAPTION * +!!full + LABEL
  let x = 0
  let deep = 0
  const names: Label[] = []
  row.items.forEach((item, i) => {
    if (i) x += item.lead + air
    const cell: Cell = { stop: item.stop, prints: [], x, y: top, w: 0, h, text: full ? top - 38 : top + h + 6 }
    if (item.group) names.push({ text: item.group, x, y: top - above, w: 0, h: LABEL })
    let px = x
    for (const p of item.on) {
      const w = p.shape * h
      cell.prints.push({ s: p.s, x: px, y: top, w, h: full ? Math.max(h, (w * p.s.size.h) / p.s.size.w) : h })
      px += p.shape * h + PAIR
    }
    cell.w = px - PAIR - x
    cell.h = Math.max(...cell.prints.map((p) => p.h))
    deep = Math.max(deep, cell.h)
    x += cell.w
    plan.cells.push(cell)
  })
  names.forEach((l, i) => (l.w = (names[i + 1]?.x ?? width + 14) - 14 - l.x))
  plan.labels.push(...names)
  return top + deep + (full ? 14 : CAPTION)
}
