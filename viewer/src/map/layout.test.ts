import { describe, expect, test } from 'vitest'
import type { Rect } from '../ctx'
import { CARD, cardAt, COUNT, headAt, headOf, layOut, nameSize, onCard, padAt, piecesOf, toward } from './layout'
import { atlas, screen } from './testing'

const WIN = { w: 1600, h: 900 }
const apart = (a: Rect, b: Rect) => a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01

const many = () => {
  const out = []
  for (let a = 0; a < 7; a++)
    for (let g = 0; g < 1 + ((a * 3) % 5); g++)
      for (let i = 0; i < 1 + ((a + g) % 6); i++)
        for (const d of i % 3 ? ['desktop', 'phone'] : ['phone']) out.push(screen(`s${a}${g}${i}--${d}`, { area: `a${a}`, group: `g${g}`, size: { w: d === 'phone' ? 390 : 1440, h: 700 + i * 900 } }))
  return atlas(out)
}

describe('layOut', () => {
  test('shows every screen once, and no two on top of each other', () => {
    const a = many()
    for (const win of [WIN, { w: 460, h: 900 }, { w: 876, h: 640 }]) {
      const l = layOut(a, null, win)
      expect(l.cards.map((c) => c.id).sort()).toEqual(a.screens.map((s) => s.id).sort())
      l.cards.forEach((c, i) => l.cards.slice(i + 1).forEach((d) => expect(apart(c, d)).toBe(true)))
      l.regions.forEach((c, i) => l.regions.slice(i + 1).forEach((d) => expect(apart(c, d)).toBe(true)))
    }
  })

  test('keeps screens inside their area, and the areas inside the map', () => {
    const l = layOut(many(), null, WIN)
    for (const c of l.cards) {
      const r = c.cell.group.region
      expect(c.x >= r.x && c.y >= r.y && c.x + c.w <= r.x + r.w && c.y + c.h <= r.y + r.h).toBe(true)
    }
    for (const r of l.regions) expect(r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= l.w + 0.01 && r.y + r.h <= l.h + 0.01).toBe(true)
  })

  test('all cards are equally high, and a tall phone page shows its first window', () => {
    const l = layOut(atlas([screen('long--phone', { size: { w: 390, h: 7900 } }), screen('short--phone'), screen('wide--desktop')]), null, WIN)
    expect(new Set(l.cards.map((c) => c.h))).toEqual(new Set([CARD]))
    expect(l.byId.get('long--phone')).toMatchObject({ more: true })
    expect(l.byId.get('short--phone')!.more).toBe(false)
    const { pic } = l.byId.get('long--phone')!
    expect(pic.w / pic.h).toBeCloseTo(390 / 844)
  })

  test('fills the window it is made for', () => {
    const a = many()
    for (const win of [WIN, { w: 1176, h: 660 }, { w: 460, h: 900 }]) {
      const l = layOut(a, null, win)
      expect(l.w / l.h).toBeCloseTo(win.w / win.h)
      expect(Math.max(...l.regions.map((r) => r.x + r.w)) / l.w).toBeCloseTo(1)
      expect(Math.max(...l.regions.map((r) => r.y + r.h)) / l.h).toBeGreaterThan(0.9)
    }
  })

  test('a few screens are not blown up, and stand in the middle', () => {
    const l = layOut(atlas([screen('one--desktop'), screen('two--desktop')]), null, { w: 2400, h: 1300 })
    expect(l.z * CARD).toBeCloseTo(340)
    const [r] = l.regions
    expect(r.y).toBeGreaterThan(100)
    expect(r.y).toBeCloseTo(l.h - r.y - r.h)
    expect(r.x).toBeCloseTo(l.w - r.x - r.w)
  })

  test('puts the phone beside its desktop, also when the capture took all desktops first', () => {
    const l = layOut(atlas([screen('one--desktop'), screen('two--desktop'), screen('two--phone'), screen('one--phone')]), null, WIN)
    expect(l.cards.map((c) => c.id)).toEqual(['one--desktop', 'one--phone', 'two--desktop', 'two--phone'])
    expect(l.byId.get('one--phone')!.y).toBe(l.byId.get('one--desktop')!.y)
  })

  test('one device only leaves out the areas it has nothing in', () => {
    const l = layOut(atlas([screen('one--desktop', { area: 'a' }), screen('two--phone', { area: 'b' })]), 'phone', WIN)
    expect(l.regions.map((r) => r.id)).toEqual(['b'])
    expect(layOut(atlas([screen('one--desktop')]), 'phone', WIN).cards).toEqual([])
  })

  test('the names keep their room on a small map', () => {
    for (const win of [WIN, { w: 1176, h: 660 }, { w: 460, h: 900 }]) {
      const l = layOut(many(), null, win)
      expect(l.room.head * l.z).toBeGreaterThan(25)
    }
  })
})

test('a button lies where it is on the page, one further down nowhere', () => {
  const c = layOut(atlas([screen('long--desktop', { size: { w: 1440, h: 5000 } })]), null, WIN).cards[0]
  const k = c.pic.w / 1440
  const r = onCard(c, { x: 100, y: 200, w: 50, h: 30 })!
  for (const [is, should] of [[r.x, c.pic.x + 100 * k], [r.y, c.pic.y + 200 * k], [r.w, 50 * k], [r.h, 30 * k]]) expect(is).toBeCloseTo(should)
  expect(onCard(c, { x: 100, y: 4000, w: 50, h: 30 })).toBeNull()
})

test('finds what is under a point, and what lies next to a screen', () => {
  const l = layOut(atlas([screen('a--phone'), screen('b--phone'), screen('c--phone', { area: 'z' })], [], ['a', 'z']), null, { w: 400, h: 900 })
  const [a, b, c] = l.cards
  expect(cardAt(l, a.x + 1, a.y + 1)).toBe(a)
  expect(cardAt(l, a.x - 5, a.y)).toBeNull()
  const head = headOf(l, l.regions[0], l.z)
  expect(headAt(l, a.x, (head.name + head.low) / 2)).toBe(l.regions[0])
  expect(headAt(l, a.x, a.y + 5)).toBeNull()
  expect(toward(l, a, 1, 0)).toBe(b)
  expect(toward(l, a, 0, 1)).toBe(c)
  expect(toward(l, a, -1, 0)).toBeNull()
})

test('an area is wide enough for its name with the count, and for two screens beside each other', () => {
  const a = many()
  a.areas.forEach((x, i) => (x.name = ['Website', 'Guests and helpers', 'Demo', 'Account', 'Administration', 'Print', 'My space'][i]))
  for (const win of [WIN, { w: 1416, h: 754 }, { w: 1176, h: 660 }, { w: 876, h: 640 }]) {
    const l = layOut(a, null, win)
    for (const r of l.regions) {
      expect(r.w * l.z - 2 * padAt(l.z) - COUNT, `${r.name} in ${win.w}`).toBeGreaterThan(r.name.length * 0.55 * nameSize(l.z))
      const wide = l.cards.filter((c) => c.cell.group.region === r).map((c) => c.cell)
      if (new Set(wide).size > 2) expect(new Set(wide.filter((c) => c.y === wide[0].y).map((c) => c.x)).size).toBeGreaterThan(1)
    }
  }
})

test('the name of an area stays with its screens, however close one gets', () => {
  const l = layOut(atlas([screen('a--desktop'), screen('b--desktop')]), null, WIN)
  const [r] = l.regions
  for (const z of [l.z, 0.6, 1.7, 4]) {
    const { top, name, low } = headOf(l, r, z)
    expect(top).toBeGreaterThanOrEqual(r.y)
    expect(name).toBeGreaterThanOrEqual(top)
    expect(low).toBeLessThan(l.cards[0].y)
    // Closer up: no more than the name, the group's name and some air.
    if (z >= 0.6) expect((l.cards[0].y - top) * z).toBeLessThan(110)
  }
})

describe('every page in its whole height', () => {
  const a = atlas([
    screen('long--desktop', { size: { w: 1440, h: 7900 } }), screen('long--phone', { size: { w: 390, h: 5000 } }),
    ...['b', 'c', 'd', 'e', 'f'].map((n) => screen(`${n}--desktop`)), screen('g--desktop', { size: { w: 1440, h: 2700 } }),
  ])
  test.each([[1500, 900], [700, 900]])('nothing lies on anything else, %i by %i', (w, h) => {
    const l = layOut(a, null, { w, h }, true)
    const c = l.byId.get('long--desktop')!
    expect(c.pic.h / c.pic.w).toBeCloseTo(7900 / 1440)
    expect(l.byId.get('b--desktop')!.h).toBe(CARD)
    expect(l.cards.some((x) => x.more)).toBe(false)
    l.cards.forEach((x, i) => l.cards.slice(i + 1).forEach((y) => expect(x.x + x.w <= y.x || y.x + y.w <= x.x || x.y + x.h <= y.y || y.y + y.h <= x.y).toBe(true)))
    for (const r of l.regions) for (const x of l.cards) expect(x.y + x.h).toBeLessThanOrEqual(r.y + r.h)
  })
  test('comes in pieces that make up the page', () => {
    const c = layOut(a, null, WIN, true).byId.get('long--desktop')!
    const all = piecesOf(c)
    expect(all.length).toBeGreaterThan(5)
    expect(all.reduce((n, p) => n + p.pic.h, 0)).toBeCloseTo(c.pic.h)
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length)
  })
})
