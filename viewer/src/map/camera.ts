/** The camera: a world point at the upper left, and pixels per world unit. No DOM. */
import type { Rect } from '../ctx'

export interface Cam { x: number; y: number; z: number }
export interface Size { w: number; h: number }
export interface Inset { top: number; right: number; bottom: number; left: number }

/** A picture is never blown up further than this: display pixels for one of the screenshot. */
export const BLOWN = 1.25
export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/** Shows `r` whole, in the part of the window that is free. */
export function fit(r: Rect, win: Size, inset: Inset, most = Infinity): Cam {
  const w = Math.max(40, win.w - inset.left - inset.right)
  const h = Math.max(40, win.h - inset.top - inset.bottom)
  const z = Math.min(w / r.w, h / r.h, most)
  return { x: r.x + r.w / 2 - (inset.left + w / 2) / z, y: r.y + r.h / 2 - (inset.top + h / 2) / z, z }
}

/** Another zoom, with the point under the pointer staying there. */
export function zoomAt(c: Cam, px: number, py: number, z: number): Cam {
  return { x: c.x + px / c.z - px / z, y: c.y + py / c.z - py / z, z }
}

/** Never lose the map: some of it stays within the middle of the window. */
export function keep(c: Cam, world: Size, win: Size): Cam {
  const mx = Math.min(win.w / 2, 240) / c.z
  const my = Math.min(win.h / 2, 200) / c.z
  return { z: c.z, x: clamp(c.x, mx - win.w / c.z, world.w - mx), y: clamp(c.y, my - win.h / c.z, world.h - my) }
}

/**
 * As `keep`, but for a view nobody chose by hand: no more of what is beside the plan than `inset`, and a plan
 * that is smaller than the free part stands in its middle.
 */
export function within(c: Cam, world: Size, win: Size, inset: Inset): Cam {
  const along = (at: number, size: number, lo: number, hi: number) => (size <= hi - lo ? (size - hi - lo) / 2 : clamp(at, -lo, size - hi))
  return {
    z: c.z,
    x: along(c.x, world.w, inset.left / c.z, (win.w - inset.right) / c.z),
    y: along(c.y, world.h, inset.top / c.z, (win.h - inset.bottom) / c.z),
  }
}

/** The smallest move that brings `r` into the free part of the window. */
export function reveal(c: Cam, r: Rect, win: Size, inset: Inset): Cam {
  const along = (from: number, size: number, lo: number, hi: number) => {
    if (size > hi - lo || from < lo) return from - lo
    return from + size > hi ? from + size - hi : 0
  }
  return {
    z: c.z,
    x: c.x + along(r.x, r.w, c.x + inset.left / c.z, c.x + (win.w - inset.right) / c.z),
    y: c.y + along(r.y, r.h, c.y + inset.top / c.z, c.y + (win.h - inset.bottom) / c.z),
  }
}

/**
 * A flight between two views that rises before it travels, so the eye keeps its bearings.
 * van Wijk and Nuij, "Smooth and efficient zooming and panning", 2003.
 */
export function flight(a: Cam, b: Cam, win: Size): { at: (t: number) => Cam; ms: number } {
  const RHO = 1.3
  const wa = win.w / a.z
  const wb = win.w / b.z
  const [ax, ay] = [a.x + wa / 2, a.y + win.h / a.z / 2]
  const [bx, by] = [b.x + wb / 2, b.y + win.h / b.z / 2]
  const [dx, dy] = [bx - ax, by - ay]
  const d = Math.hypot(dx, dy)
  let path: (s: number) => [number, number]
  let long: number
  if (d < 1e-3 * wa) {
    const k = wb < wa ? -1 : 1
    long = Math.abs(Math.log(wb / wa)) / RHO
    path = (s) => [0, wa * Math.exp(k * RHO * s)]
  } else {
    const r = (w: number, sign: number) => {
      const q = (wb * wb - wa * wa + sign * RHO ** 4 * d * d) / (2 * w * RHO ** 2 * d)
      return Math.log(Math.sqrt(q * q + 1) - q)
    }
    const r0 = r(wa, 1)
    long = (r(wb, -1) - r0) / RHO
    path = (s) => [
      (wa / RHO ** 2) * (Math.cosh(r0) * Math.tanh(RHO * s + r0) - Math.sinh(r0)) / d,
      (wa * Math.cosh(r0)) / Math.cosh(RHO * s + r0),
    ]
  }
  return {
    ms: clamp(170 + long * 115, 200, 460),
    at: (t) => {
      if (t >= 1) return b
      const e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2
      const [u, w] = path(e * long)
      const z = win.w / w
      return { z, x: ax + dx * u - w / 2, y: ay + dy * u - win.h / z / 2 }
    },
  }
}

/**
 * A notched wheel zooms, a trackpad pans. Browsers do not say which it is; the size of a notch does. `ratio` is the
 * scaling of the display, by which some multiply it.
 */
export function isNotched(e: { deltaMode: number; deltaX: number; deltaY: number; wheelDeltaY?: number }, ratio = 1): boolean {
  if (e.deltaMode !== 0) return true
  if (e.deltaX !== 0 || !e.deltaY) return false
  if (e.wheelDeltaY === undefined) return Math.abs(e.deltaY) >= 100
  const notches = (one: number) => Math.abs(e.wheelDeltaY!) / one
  // Rounded to whole numbers on the way here: 149 is one notch at 125 %.
  return [120, 120 * ratio].some((one) => Math.round(notches(one)) >= 1 && Math.abs(notches(one) - Math.round(notches(one))) * one < 1.5)
}
