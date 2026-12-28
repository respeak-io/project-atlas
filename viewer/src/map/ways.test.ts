import { expect, test } from 'vitest'
import type { Edge } from '../ctx'
import { layOut } from './layout'
import { atlas, edge, screen } from './testing'
import { isWalk, lit, sorted, waysOf } from './ways'

const edges = [
  edge('a--phone', 'b--phone', { step: true, via: null, label: null, rect: null }),
  edge('a--phone', 'c--phone', { global: true }),
  edge('b--phone', 'a--phone'),
  edge('a--phone', 'a--phone'),
  edge('a--desktop', 'b--desktop', { step: true }),
]
const a = atlas(['a--phone', 'b--phone', 'c--phone', 'a--desktop', 'b--desktop'].map((id) => screen(id)), edges)
const WIN = { w: 1600, h: 900 }
const l = layOut(a, null, WIN)
const outOf = (id: string) => edges.filter((e) => e.from === id)
const into = (id: string) => edges.filter((e) => e.to === id)
const ends = (list: Edge[]) => list.map((e) => `${e.from}>${e.to}`)

test('menu links show only when asked for, and nothing leads to itself', () => {
  expect(ends(waysOf('a--phone', l, outOf, into, false).outs)).toEqual(['a--phone>b--phone'])
  expect(ends(waysOf('a--phone', l, outOf, into, true).outs)).toEqual(['a--phone>b--phone', 'a--phone>c--phone'])
  expect(ends(waysOf('a--phone', l, outOf, into, true).ins)).toEqual(['b--phone>a--phone'])
})

test('ways are sorted into walked, links and menu, of the devices on the map', () => {
  const all = sorted(edges, l)
  expect([ends(all.walked), ends(all.links), ends(all.menu)]).toEqual([['a--phone>b--phone', 'a--desktop>b--desktop'], ['b--phone>a--phone'], ['a--phone>c--phone']])
  expect(ends(sorted(edges, layOut(a, 'phone', WIN)).walked)).toEqual(['a--phone>b--phone'])
})

test('doors are in the order of the page, the menu after them', () => {
  const at = (to: string, y: number, o = {}) => edge('a--phone', to, { rect: { x: 0, y, w: 9, h: 9 }, ...o })
  const list = [at('b--desktop', 5, { global: true }), at('c--phone', 900), at('b--phone', 40)]
  expect(ends(waysOf('a--phone', l, () => list, () => [], true).outs)).toEqual(['a--phone>b--phone', 'a--phone>c--phone', 'a--phone>b--desktop'])
})

test('a click and a step are a walk, a link is an address', () => {
  expect([edge('a', 'b', { via: 'click' }), edge('a', 'b', { step: true }), edge('a', 'b')].map(isWalk)).toEqual([true, true, false])
})

test('lit: everything, or the screen with its neighbours and what was found', () => {
  expect(lit(null, null, null)).toBeNull()
  const ways = waysOf('a--phone', l, outOf, into, false)
  expect([...lit('a--phone', ways, new Set(['c--phone']))!].sort()).toEqual(['a--phone', 'b--phone', 'c--phone'])
  expect(lit(null, null, new Set())!.size).toBe(0)
})
