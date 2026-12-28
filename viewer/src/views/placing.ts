/** Where the picture of one large screen stands, and the lists beside it. No DOM. */
import type { Rect } from '../ctx'
import type { Kind } from '../device'

export interface Room {
  w: number
  h: number
  /** What the device shows at once, and the whole page. In the page's own pixels. */
  win: { w: number; h: number }
  page: { w: number; h: number }
  kind: Kind
  /** One pixel of the page for one of the screen. */
  actual: boolean
}

export interface Placing {
  frame: Rect
  /** Pixels for one of the page. */
  k: number
  /** Which lists there is room for: both, only where it leads to, or none. */
  lists: 'both' | 'out' | 'none'
  side: number
  /** The left edges of the lists. */
  out: number
  into: number
}

/** The picture may lose this much of its size to the lists. More, and they stay away. */
const WORTH = 0.78
/** Around the picture, with the edge of a phone. */
const RIM = 16

export function placing({ w, h, win, page, kind, actual }: Room): Placing {
  const bezel = kind === 'desktop' ? 0 : 7
  const side = w > 1300 ? 216 : w > 1000 ? 184 : 156
  // Enough for a wire to bend. A phone leaves more room, and long wires are easier to follow.
  const [least, best] = kind === 'phone' ? [62, 104] : [44, 72]
  const high = Math.max(80, h - 2 * (bezel + 6))
  const fit = (room: number) => (actual ? 1 : Math.min(1, Math.max(120, room) / win.w, high / win.h))
  const alone = w - 2 * (RIM + bezel)
  const rooms = { both: w - 2 * (side + least + 12), out: w - (side + least + 12) - RIM - bezel, none: alone }
  const good = (room: number) => (actual ? win.w <= room : fit(room) >= fit(alone) * WORTH)
  const lists = good(rooms.both) ? 'both' : good(rooms.out) ? 'out' : 'none'
  const k = fit(rooms[lists])
  const fw = Math.round(Math.min(win.w * k, alone))
  const fh = Math.round(Math.min(high, win.h * k, page.h * k))
  const spare = lists === 'both' ? (w - fw) / 2 - side - 12 : w - fw - side - 12 - RIM - bezel
  const gap = lists === 'none' ? 0 : Math.round(Math.max(least, Math.min(best, spare)))
  const x = Math.round(lists === 'out' ? Math.max(RIM + bezel, (w - fw - gap - side) / 2) : (w - fw) / 2)
  return { frame: { x, y: Math.round((h - fh) / 2), w: fw, h: fh }, k, lists, side, out: x + fw + gap, into: x - gap - side }
}

/** How far a round corner of `r` has taken the edge back, `y` below its beginning. */
export const inset = (y: number, h: number, r: number): number => {
  const d = r - Math.min(y, h - y)
  return d > 0 ? r - Math.sqrt(Math.max(0, r * r - d * d)) : 0
}

/** A wire from one side to the other: level at both ends. */
export function bend(x1: number, y1: number, x2: number, y2: number): string {
  const n = (v: number) => +v.toFixed(2)
  const m = n((x1 + x2) / 2)
  return `M${n(x1)} ${n(y1)}C${m} ${n(y1)} ${m} ${n(y2)} ${n(x2)} ${n(y2)}`
}
