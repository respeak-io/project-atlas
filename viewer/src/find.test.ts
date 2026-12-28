import { expect, test } from 'vitest'
import { entry, search } from './find'
import { atlas, edge, screen } from './map/testing'

const s = screen('x--phone', { title: 'Für deine Gäste', path: '/v/start', group: 'Ankommen', checks: { violations: [], unsure: [], overflow: 0, smallText: [], headings: ['Eure Runde'] } })
const to = screen('y--phone', { title: 'Wie zählt ihr?' })
const outs = [
  edge(s.id, 'm--phone', { label: 'Einstellungen', global: true }), edge(s.id, 'z--phone', { label: 'Runde  starten' }),
  edge(s.id, to.id, { label: 'Eigene Runde starten', step: true }),
]
const all = atlas([s, to], outs)
all.areas = [{ id: 'a', name: 'Mein Space', blurb: '' }]
const entries = [entry(all, s, outs), entry(all, to, [])]
const run = (q: string) => search(entries, q)?.map((h) => [h.screen.id, h.edge?.to ?? null])

test('takes every word, anywhere, without accents or case', () => {
  for (const q of ['gaste', 'GÄSTE für', 'eure ankommen', 'deine space', '/v/start', 'x--phone']) expect(run(q)).toEqual([['x--phone', null]])
  expect(run('gäste desktop')).toEqual([])
  expect(run('  ')).toBeUndefined()
})

test('finds a button by its label and says where it leads, the walked one first', () => {
  expect(run('runde starten')).toEqual([['x--phone', 'y--phone']])
  expect(run('gäste eigene')).toEqual([['x--phone', 'y--phone']])
})

test('leaves menu links out', () => expect(run('einstellungen')).toEqual([]))

test('a title comes before a label', () => {
  const more = [entry(all, s, [edge(s.id, to.id, { label: 'Wie zählt ihr?' })]), entries[1]]
  expect(search(more, 'zählt')!.map((h) => h.screen.id)).toEqual(['y--phone', 'x--phone'])
})
