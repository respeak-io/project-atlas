import { describe, expect, test } from 'vitest'
import type { Edge, Rect, Screen } from '../ctx'
import { shownOn, stopsOf, waysOf } from './walk'

const screen = (id: string, area = 'a', group = 'g') => ({ id, screen: id.split('--')[0], device: id.split('--')[1], area, group }) as Screen
const devices = { desktop: {}, phone: {} } as never
const areas = [{ id: 'b', name: 'B', blurb: '' }, { id: 'a', name: 'A', blurb: '' }]

describe('the order of the screens', () => {
  const screens = [screen('one--phone'), screen('one--desktop'), screen('two--desktop', 'a', 'h'), screen('three--phone'), screen('four--phone', 'b')]
  const stops = stopsOf({ areas, devices, screens }, null)
  test('is that of the areas, then of the groups; a screen is there once', () => {
    expect(stops.map((s) => s.key)).toEqual(['four', 'one', 'three', 'two'])
    expect(stops[1].on.map((s) => s.device)).toEqual(['desktop', 'phone'])
  })
  test('with a device, only what was captured on it, and all of its devices stay known', () => {
    const on = stopsOf({ areas, devices, screens }, 'desktop')
    expect(on.map((s) => s.key)).toEqual(['one', 'two'])
    expect(on[0].on).toHaveLength(2)
  })
  test('a screen that is not on the device one looks at is shown as it is', () => {
    expect(shownOn(stops[1], 'phone').id).toBe('one--phone')
    expect(shownOn(stops[3], 'phone').id).toBe('two--desktop')
  })
})

test('ways on stand as their buttons do: down the page, and in a row from the left', () => {
  const edge = (to: string, rect: Partial<Rect> | null, global = false) => ({ from: 'x', to, global, rect: rect && { x: 0, y: 0, w: 10, h: 20, ...rect } }) as Edge
  const { own, menu } = waysOf([edge('lost', null), edge('low', { y: 500 }), edge('right', { x: 200, y: 41 }), edge('left', { y: 40 }), edge('menu', { y: 0 }, true), edge('gone', {})], (id) => id !== 'gone')
  expect(own.map((e) => e.to)).toEqual(['left', 'right', 'low', 'lost'])
  expect(menu.map((e) => e.to)).toEqual(['menu'])
})
