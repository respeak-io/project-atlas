import { expect, test } from 'vitest'
import { curve, pointAt, tip } from './route'

const box = (x: number, y = 0, w = 100, h = 100) => ({ x, y, w, h })

test('neighbours are joined straight, there and back by two lines', () => {
  const [there, back] = [curve(box(0), box(140)), curve(box(140), box(0))]
  expect([there[0], there[6], there[1] - there[7]]).toEqual([100, 140, 0])
  expect([back[0], back[6]]).toEqual([140, 100])
  expect(Math.abs(there[1] - back[1])).toBeGreaterThan(5)
})

test('on one line the way goes below the screens in between', () => {
  const c = curve(box(0), box(560))
  const inside = Array.from({ length: 60 }, (_, i) => pointAt(c, i / 59)).filter(([, y]) => y < 100)
  expect(inside.length).toBeLessThan(3)
  expect(c[7]).toBe(100)
})

test('to another line it leaves and arrives at the edges that face each other', () => {
  const down = curve(box(0), box(900, 600))
  expect([down[1], down[7]]).toEqual([100, 600])
  const up = curve(box(900, 600), box(0))
  expect([up[1], up[7]]).toEqual([600, 100])
})

test('an arrow points the way its line arrives', () => {
  const t = tip(curve(box(0), box(0, 600)), 4)
  expect(t.angle).toBeCloseTo(Math.PI / 2)
  expect(t.y).toBeCloseTo(596)
})
