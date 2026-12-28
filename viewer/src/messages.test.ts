import { describe, expect, test } from 'vitest'
import { heard } from './messages'

/** Enough of `CSS.supports` for here. */
const supports = (property: string, v: string) => (property === 'color' ? /^(#[\da-f]{3,8}|rgba?\([\d., /%]+\)|color-mix\(.+\)|var\(.+\)|red)$/i.test(v) : !/[#<]/.test(v))
const say = (m: object) => heard({ atlas: 1, ...m }, supports)

test('what is not for us is nothing', () => {
  for (const m of [null, 'x', 3, {}, { atlas: 2, type: 'go', hash: '#map' }, { atlas: 1 }, { atlas: 1, type: 'theme', theme: 'dark' }]) expect(heard(m, supports)).toBeNull()
})

describe('look', () => {
  test('takes colours and fonts under our names', () => {
    const got = say({ type: 'look', theme: 'dark', tokens: { ground: '#0b0a10', lineStrong: 'rgba(255,255,255,.12)', routeInk: 'color-mix(in srgb, #a78bfa 86%, white 14%)', font: '"Segoe UI", sans-serif' } })
    expect(got).toEqual({ type: 'look', theme: 'dark', tokens: new Map([['--ground', '#0b0a10'], ['--line-strong', 'rgba(255,255,255,.12)'], ['--route-ink', 'color-mix(in srgb, #a78bfa 86%, white 14%)'], ['--font', '"Segoe UI", sans-serif']]) })
  })
  test('leaves out what is no colour, no name of ours or could do more than colour', () => {
    const tokens = { ground: 'var(--x)', panel: 'url(https://example.org/x)', raised: '#fff; } body { display: none', ink: 12, quiet: '', faint: 'nonsense', line: `#${'f'.repeat(400)}`, constructor: 'red', other: 'red', warn: 'red' }
    expect(say({ type: 'look', theme: 'light', tokens })).toEqual({ type: 'look', theme: 'light', tokens: new Map([['--warn', 'red']]) })
  })
  test('leaves out words that stand for another colour or for none', () => {
    const words = ['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'currentcolor', 'CurrentColor', ' transparent ']
    for (const word of words) expect(heard({ atlas: 1, type: 'look', theme: 'dark', tokens: { ink: word, font: word } }, () => true)).toEqual({ type: 'look', theme: 'dark', tokens: new Map() })
  })
  test('needs a theme, not tokens', () => {
    expect(say({ type: 'look', tokens: {} })).toBeNull()
    expect(say({ type: 'look', theme: 'dark' })).toEqual({ type: 'look', theme: 'dark', tokens: new Map() })
  })
})

test('go, with or without the sign', () => {
  expect(say({ type: 'go', hash: 'screens?sheet=1' })).toEqual({ type: 'go', hash: '#screens?sheet=1' })
  expect(say({ type: 'go', hash: 3 })).toBeNull()
})

test('set knows the views; an unknown one does not cost the device', () => {
  expect(say({ type: 'set', view: 'screens' })).toEqual({ type: 'set', view: 'screens' })
  expect(say({ type: 'set', view: 'settings', device: null })).toEqual({ type: 'set', device: null })
  expect(say({ type: 'set', view: 'settings' })).toBeNull()
  expect(say({ type: 'set', device: 4 })).toBeNull()
})

test('do knows one act', () => {
  expect(say({ type: 'do', act: 'find' })).toEqual({ type: 'do', act: 'find' })
  expect(say({ type: 'do', act: 'delete' })).toBeNull()
})
