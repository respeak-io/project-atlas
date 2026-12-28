import { describe, expect, test } from 'vitest'
import type { Screen } from '../ctx'
import { type Plan, planSheet } from './sheetplan'
import { stopsOf } from './walk'

const devices = { desktop: { label: 'Desktop', width: 1440, height: 900, touch: false }, phone: { label: 'Phone', width: 390, height: 844, touch: true } }
const areas = [{ id: 'a', name: 'A', blurb: '' }, { id: 'none', name: 'Empty', blurb: '' }, { id: 'b', name: 'B', blurb: '' }]
const screen = (name: string, device: 'desktop' | 'phone', area: string, group: string) => ({ id: `${name}--${device}`, screen: name, device, area, group, title: name, size: { w: 1, h: 1 } }) as Screen
const screens = areas.flatMap((a) => a.id === 'none' ? [] : Array.from({ length: 23 }, (_, i) => [screen(`${a.id}${i}`, 'desktop', a.id, `g${i >> 2}`), ...(i % 3 ? [screen(`${a.id}${i}`, 'phone', a.id, `g${i >> 2}`)] : [])]).flat())
const plan = (width: number, high: number, device: string | null = null) => planSheet(stopsOf({ areas, devices, screens }, device), areas, devices, device, { width, high, name: (t) => t.length * 7 })
const rows = (p: Plan) => [...new Set(p.cells.map((c) => c.y))].map((y) => p.cells.filter((c) => c.y === y))

describe.each([[1520, 176], [1520, 116], [1100, 264], [820, 176], [360, 116]])('a sheet %i wide with pictures %i high', (width, high) => {
  const p = plan(width, high)
  test('has every screen once, and none lies on another or beyond the edge', () => {
    expect(p.cells.flatMap((c) => c.prints).map((x) => x.s.id).sort()).toEqual(screens.map((s) => s.id).sort())
    for (const row of rows(p)) row.forEach((c, i) => {
      expect(c.x + c.w).toBeLessThanOrEqual(width + 0.01)
      if (i) expect(c.x).toBeGreaterThan(row[i - 1].x + row[i - 1].w)
    })
  })
  test('has rows of one height that end at the edge, except the last of an area', () => {
    const all = rows(p)
    all.forEach((row, i) => {
      expect(new Set(row.map((c) => c.h)).size).toBe(1)
      const last = all[i + 1]?.[0].stop.area !== row[0].stop.area
      const end = row.at(-1)!
      if (!last && row.length > 2) expect(end.x + end.w).toBeGreaterThan(width * 0.97)
    })
  })
})

test('an area without screens takes no room; a device leaves only its own', () => {
  const p = plan(1520, 176, 'phone')
  expect(p.territories.map((t) => t.area.id)).toEqual(['a', 'b'])
  expect(p.cells.every((c) => c.prints.length === 1 && c.prints[0].s.device === 'phone')).toBe(true)
  expect(p.territories[0].count).toBe(p.cells.filter((c) => c.stop.area === 'a').length)
})

test('the names of groups in one row do not run into each other', () => {
  const p = plan(1520, 116)
  for (const l of p.labels) expect(l.w).toBeGreaterThanOrEqual(l.text.length * 7 - 1)
})

test('pages in their whole height: a row begins at one edge, and the next one below the longest', () => {
  const long = screens.map((s, i) => ({ ...s, size: { w: devices[s.device as 'phone'].width, h: devices[s.device as 'phone'].height * (i % 5 ? 1 : 6) } }))
  const p = planSheet(stopsOf({ areas, devices, screens: long }, null), areas, devices, null, { width: 1520, high: 176, name: (t) => t.length * 7, full: true })
  const all = rows(p)
  all.forEach((row, i) => {
    const low = Math.max(...row.map((c) => c.y + c.h))
    if (all[i + 1]) expect(all[i + 1][0].text).toBeGreaterThan(low)
    for (const c of row) expect(c.text).toBeLessThan(c.y)
  })
  for (const x of p.cells.flatMap((c) => c.prints)) expect(x.h / x.w).toBeCloseTo(x.s.size.h / x.s.size.w, 1)
})
