import { expect, test } from 'vitest'
import { apart, contrast, legible, type Rgb } from './contrast'

const [WHITE, BLACK]: Rgb[] = [[255, 255, 255], [0, 0, 0]]

test('black on white is 21, and the order does not matter', () => {
  expect(contrast(BLACK, WHITE)).toBeCloseTo(21, 5)
  expect(contrast(WHITE, BLACK)).toBeCloseTo(21, 5)
})

test('a text that can be read stays as it is', () => expect(legible([89, 97, 108], BLACK, [WHITE])).toEqual([89, 97, 108]))

test('a text too faint for its ground is moved towards the ink, and no further than needed', () => {
  const grounds: Rgb[] = [[11, 10, 16], [22, 20, 29]]
  const got = legible([115, 109, 132], [239, 236, 245], grounds)
  for (const g of grounds) expect(contrast(got, g)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(got, grounds[1])).toBeLessThan(5)
})

test('the mark of a change is another colour than the way', () => {
  const warn: Rgb = [224, 164, 74]
  expect(apart(warn, [192, 97, 232])).toEqual(warn)
  expect(apart(warn, [128, 128, 128])).toEqual(warn)
  // Yellow: the mark goes to an orange red. Orange: to a yellow.
  const [r, g, b] = apart(warn, [230, 180, 34])
  expect(r).toBeGreaterThan(200)
  expect(g).toBeLessThan(120)
  expect(b).toBeLessThan(90)
  const y = apart(warn, [232, 90, 30])
  expect(y[1]).toBeGreaterThan(180)
})
