import { expect, test } from 'vitest'
import { carried, easeInOut, easeOut, MS, mix } from './motion'

const from = { x: 100, y: 50, w: 40, h: 25 }
const to = { x: 10, y: 20, w: 800, h: 400 }
const numbers = (s: string) => s.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number)

test('the box starts on one rectangle and ends on the other', () => {
  const { outer } = carried(from, to)
  const [dx, dy, sx, sy] = numbers(outer[0])
  expect([to.x + dx, to.y + dy, to.w * sx, to.h * sy]).toEqual([100, 50, 40, 25])
  expect(numbers(outer.at(-1)!)).toEqual([0, 0, 1, 1])
})

test('the picture keeps its proportions all the way', () => {
  const { outer, inner } = carried(from, to)
  outer.forEach((o, i) => {
    const [, , sx, sy] = numbers(o)
    expect(sy * numbers(inner[i].replace('scaleY', ''))[0]).toBeCloseTo(sx, 3)
  })
})

test('curves start and end where they should, and nothing takes longer than 460 ms', () => {
  for (const e of [easeOut, easeInOut]) expect([e(0), e(1)]).toEqual([0, 1])
  expect(mix(from, to, 0.5)).toEqual({ x: 55, y: 35, w: 420, h: 212.5 })
  expect(Math.max(...Object.values(MS))).toBe(460)
})
