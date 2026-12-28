import { describe, expect, test } from 'vitest'
import { fit, flight, isNotched, keep, reveal, within, zoomAt } from './camera'

const win = { w: 1000, h: 500 }
const none = { top: 0, right: 0, bottom: 0, left: 0 }

test('fit centres a box in the part that is free', () => {
  expect(fit({ x: 0, y: 0, w: 2000, h: 500 }, win, none)).toEqual({ x: 0, y: -250, z: 0.5 })
  const c = fit({ x: 0, y: 0, w: 100, h: 100 }, win, { ...none, left: 400 }, 1)
  expect((50 - c.x) * c.z).toBe(700)
})

test('zooming keeps the point under the pointer', () => {
  const c = zoomAt({ x: 10, y: 20, z: 1 }, 300, 200, 4)
  expect([c.x + 300 / 4, c.y + 200 / 4]).toEqual([310, 220])
})

test('the map cannot be lost', () => {
  const c = keep({ x: 1e6, y: -1e6, z: 1 }, { w: 3000, h: 2000 }, win)
  expect(c.x).toBeLessThan(3000)
  expect(c.y).toBeGreaterThan(-500)
})

test('a view nobody chose shows no more beside the plan than its margins', () => {
  const inset = { top: 50, right: 12, bottom: 50, left: 312 }
  const world = { w: 3000, h: 2000 }
  expect(within({ x: -900, y: -900, z: 1 }, world, win, inset)).toEqual({ x: -312, y: -50, z: 1 })
  expect(within({ x: 9000, y: 9000, z: 1 }, world, win, inset)).toEqual({ x: 2012, y: 1550, z: 1 })
  expect(within({ x: 700, y: 800, z: 1 }, world, win, inset)).toEqual({ x: 700, y: 800, z: 1 })
  // All of it has room: in the middle of the free part.
  const c = within({ x: 0, y: 0, z: 0.1 }, world, win, inset)
  expect((1500 - c.x) * c.z).toBeCloseTo((312 + 988) / 2)
})

test('reveal moves no further than needed', () => {
  const c = { x: 0, y: 0, z: 1 }
  expect(reveal(c, { x: 10, y: 10, w: 50, h: 50 }, win, none)).toEqual(c)
  expect(reveal(c, { x: 980, y: 10, w: 50, h: 50 }, win, none)).toEqual({ x: 30, y: 0, z: 1 })
  expect(reveal(c, { x: 10, y: 10, w: 50, h: 50 }, win, { ...none, left: 100 })).toEqual({ x: -90, y: 0, z: 1 })
})

describe('flight', () => {
  test('starts and lands where it should', () => {
    for (const b of [{ x: 4000, y: 300, z: 2 }, { x: 0, y: 0, z: 3 }, { x: 0.001, y: 0, z: 1 }]) {
      const a = { x: 0, y: 0, z: 1 }
      const f = flight(a, b, win)
      for (const k of ['x', 'y', 'z'] as const) {
        expect(f.at(0)[k]).toBeCloseTo(a[k], 1)
        expect(f.at(0.999999)[k]).toBeCloseTo(b[k], 1)
      }
      expect(f.at(1)).toBe(b)
      expect(f.ms).toBeLessThanOrEqual(460)
    }
  })
  test('rises over a long way', () => {
    expect(flight({ x: 0, y: 0, z: 1 }, { x: 9000, y: 0, z: 1 }, win).at(0.5).z).toBeLessThan(0.7)
  })
})

test('tells a notched wheel from a trackpad', () => {
  expect(isNotched({ deltaMode: 0, deltaX: 0, deltaY: 100, wheelDeltaY: -120 })).toBe(true)
  expect(isNotched({ deltaMode: 1, deltaX: 0, deltaY: 3 })).toBe(true)
  expect(isNotched({ deltaMode: 0, deltaX: 0, deltaY: 12, wheelDeltaY: -36 })).toBe(false)
  expect(isNotched({ deltaMode: 0, deltaX: 4, deltaY: 100, wheelDeltaY: -120 })).toBe(false)
  // A display at 125 %, where one notch arrives as 149 or 150.
  expect(isNotched({ deltaMode: 0, deltaX: 0, deltaY: 100, wheelDeltaY: -149 }, 1.25)).toBe(true)
  expect(isNotched({ deltaMode: 0, deltaX: 0, deltaY: 200, wheelDeltaY: -299 }, 1.25)).toBe(true)
  expect(isNotched({ deltaMode: 0, deltaX: 0, deltaY: 90, wheelDeltaY: -131 }, 1.25)).toBe(false)
})
