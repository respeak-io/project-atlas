/** The lines between screens. World units, no DOM. */
import type { Rect } from '../ctx'

/** One cubic: start, two handles, end. */
export type Curve = [number, number, number, number, number, number, number, number]

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/** Closer than this, two cards on a line are neighbours. */
const NEXT = 90

/**
 * Neighbours are joined straight, screens on one line by an arc below it, all others from edge to edge. Names
 * start at the left of a card, above and below, so lines dock on its right part; there and back again are two lines.
 */
export function curve(a: Rect, b: Rect): Curve {
  const right = b.x > a.x
  if (Math.abs(a.y - b.y) < 4) {
    const gap = right ? b.x - (a.x + a.w) : a.x - (b.x + b.w)
    if (gap < NEXT) {
      const y = a.y + Math.min(a.h, b.h) / 2 + (right ? 0 : -26)
      const [x0, x1] = right ? [a.x + a.w, b.x] : [a.x, b.x + b.w]
      const reach = (x1 - x0) * 0.4
      return [x0, y, x0 + reach, y, x1 - reach, y, x1, y]
    }
    const [y0, y1] = [a.y + a.h, b.y + b.h]
    const [x0, x1] = [a.x + a.w * (right ? 0.7 : 0.6), b.x + b.w * (right ? 0.86 : 0.92)]
    const deep = clamp(24 + Math.abs(x0 - x1) * 0.055, 32, 78)
    const out = (right ? 1 : -1) * deep * 0.35
    const low = Math.max(y0, y1) + deep
    return [x0, y0, x0 + out, low, x1 - out, low, x1, y1]
  }
  const down = b.y > a.y
  const aside = (b.x + b.w / 2 - a.x - a.w / 2) / 3000
  const x0 = a.x + a.w * clamp(0.68 + aside, 0.56, 0.8)
  const x1 = b.x + b.w * clamp(0.95 - aside, 0.93, 0.97)
  const [y0, y1] = down ? [a.y + a.h, b.y] : [a.y, b.y + b.h]
  const reach = clamp(Math.abs(y1 - y0) * 0.5, 34, 420) * (down ? 1 : -1)
  return [x0, y0, x0, y0 + reach, x1, y1 - reach, x1, y1]
}

/** Where the head of an arrow stands: its tip a little before the end, pointing the way the line arrives. */
export function tip(c: Curve, short: number): { x: number; y: number; angle: number } {
  const angle = Math.atan2(c[7] - c[5], c[6] - c[4])
  return { x: c[6] - Math.cos(angle) * short, y: c[7] - Math.sin(angle) * short, angle }
}

export function pointAt(c: Curve, t: number): [number, number] {
  const u = 1 - t
  const [a, b, d, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return [a * c[0] + b * c[2] + d * c[4] + e * c[6], a * c[1] + b * c[3] + d * c[5] + e * c[7]]
}
