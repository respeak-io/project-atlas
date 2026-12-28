import { expect, test } from 'vitest'
import { kindOf } from './device'

const d = (width: number, height: number, touch = false, label = 'X') => ({ width, height, touch, label })

test('tells devices apart by size and touch, a television only by its name', () => {
  expect(kindOf('desktop', d(1440, 900))).toBe('desktop')
  expect(kindOf('big', d(1920, 1080))).toBe('desktop')
  expect(kindOf('tv', d(1920, 1080, false, 'Fernseher'))).toBe('tv')
  expect(kindOf('hall', d(1920, 1080, false, 'TV in the hall'))).toBe('tv')
  expect(kindOf('phone', d(390, 844, true))).toBe('phone')
  expect(kindOf('phone-wide', d(844, 390, true))).toBe('phone')
  expect(kindOf('ipad', d(820, 1180, true))).toBe('tablet')
  expect(kindOf('surface', d(1920, 1280, true))).toBe('desktop')
})
