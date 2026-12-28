import { describe, expect, test } from 'vitest'
import { bend, inset, placing, type Room } from './placing'

const desktop: Room = { w: 1688, h: 830, win: { w: 1440, h: 900 }, page: { w: 1440, h: 3000 }, kind: 'desktop', actual: false }
const phone: Room = { ...desktop, win: { w: 390, h: 844 }, page: { w: 390, h: 844 }, kind: 'phone' }

describe('one large screen', () => {
  test('has a list on both sides where the picture hardly loses by it', () => {
    for (const room of [desktop, phone, { ...phone, w: 900, h: 560 }]) {
      const p = placing(room)
      expect(p.lists).toBe('both')
      expect(p.into).toBeGreaterThanOrEqual(8)
      expect(p.out + p.side).toBeLessThanOrEqual(room.w - 8)
    }
  })
  test('keeps the way on when only one list has room, and gives up both before it gets small', () => {
    const out = placing({ ...desktop, w: 968, h: 560 })
    expect(out.lists).toBe('out')
    expect(out.frame.x).toBeGreaterThanOrEqual(16)
    expect(out.out + out.side).toBeLessThanOrEqual(968 - 8)
    const none = placing({ ...desktop, w: 700, h: 560 })
    expect(none.lists).toBe('none')
    expect(none.frame.w).toBe(700 - 32)
  })
  test('is never larger than it is, and never out of its window', () => {
    expect(placing({ ...phone, w: 3000, h: 2000 }).k).toBe(1)
    const p = placing({ ...desktop, w: 1000, h: 500, actual: true })
    expect([p.k, p.lists]).toEqual([1, 'none'])
    expect(p.frame.w).toBeLessThanOrEqual(1000)
    expect(p.frame.h).toBeLessThanOrEqual(500)
  })
  test('a page shorter than its window ends where it ends', () => {
    expect(placing({ ...desktop, page: { w: 1440, h: 450 } }).frame.h).toBe(Math.round(450 * placing(desktop).k))
  })
})

test('a wire starts on the edge of the picture, also where its corner is round', () => {
  expect(inset(100, 800, 24)).toBe(0)
  expect(inset(0, 800, 24)).toBe(24)
  expect(inset(790, 800, 24)).toBeCloseTo(inset(10, 800, 24))
  expect(bend(0, 10, 100, 50)).toBe('M0 10C50 10 50 50 100 50')
})
