import { expect, test } from 'vitest'
import { wrap } from './draw'
import { pick, tierFor } from './pictures'

const each = (t: string) => t.length

test('text is wrapped at spaces and cut with an ellipsis', () => {
  expect(wrap('Bahn wählen', 20, 2, each)).toEqual(['Bahn wählen'])
  expect(wrap('Geteiltes Ergebnis, bei Freunden', 20, 2, each)).toEqual(['Geteiltes Ergebnis,', 'bei Freunden'])
  expect(wrap('Geteiltes Ergebnis, bei Freunden', 12, 2, each)).toEqual(['Geteiltes', 'Ergebnis, b…'])
  expect(wrap('Auftragsverarbeitung', 8, 2, each)).toEqual(['Auftrag…'])
  expect(wrap('Auftrag', 0, 1, each)).toEqual([])
})

test('the smallest picture that is sharp enough', () => {
  expect([40, 52, 100, 200, 400, 900].map((need) => tierFor(need, 51, 450))).toEqual([0, 0, 1, 2, 3, 4])
  // On a small atlas the copy made for Fit is larger than the ones in between.
  expect(tierFor(300, 340, 450)).toBe(0)
})

test('a sharp picture that is loaded is drawn, never a smaller one beside it', () => {
  expect(pick([1, 1, 1, null], 2)).toBe(2)
  expect(pick([1, 1, null, 1], 2)).toBe(3)
  expect(pick([1, 1, null, null], 3)).toBe(1)
  expect(pick([null, null, null, null], 1)).toBe(-1)
})
