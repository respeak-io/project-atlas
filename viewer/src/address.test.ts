import { describe, expect, test } from 'vitest'
import { decoded, folder, readState, START, writeState } from './address'

const here = 'http://localhost:4874/viewer/?atlas=/x/#map'

test('a folder of this site, whole', () => {
  expect(folder('./atlas', here)).toBe('http://localhost:4874/viewer/atlas/')
  expect(folder('/shop/?a=1#b', here)).toBe('http://localhost:4874/shop/')
})

test('another site is refused, however it is spelled', () => {
  for (const raw of ['https://example.org/x/', '//example.org/x/', 'http://localhost:4875/x/', '\\\\example.org/x', 'http://', 'javascript:alert(1)', 'data:,x'])
    expect(folder(raw, here)).toBeNull()
})

test('a path that looks like a host stays on this site', () => {
  for (const raw of ['/..//example.org/x/', '/.//example.org/x/']) {
    const at = folder(raw, here)!
    expect(new URL(`${at}atlas.json`, here).host).toBe('localhost:4874')
  }
})

test('the scheme of a desktop app counts as a site', () => {
  expect(folder('/atlas/', 'tauri://localhost/index.html')).toBe('tauri://localhost/atlas/')
  expect(folder('tauri://elsewhere/atlas/', 'tauri://localhost/index.html')).toBeNull()
})

test('a broken escape is text, not an error', () => {
  expect([decoded('first%20round'), decoded('100%')]).toEqual(['first round', '100%'])
})

describe('where in the atlas', () => {
  const known = { screen: (id: string) => ['start--phone', 'end--phone'].includes(id), device: (id: string) => id === 'phone' }
  const read = (hash: string) => readState(hash, known)

  test('what is written can be read again', () => {
    for (const hash of ['#map', '#map?at=start--phone', '#screens?at=start--phone&device=phone', '#screens?sheet=1', '#screens?sheet=1&at=end--phone', '#stories/first%20round?at=3', '#changes?at=end--phone&q=gast'])
      expect(writeState(read(hash).state)).toBe(hash)
  })

  test('a screen over another view, as it used to be, is the screen, large', () => {
    for (const hash of ['#map?screen=start--phone', '#stories/first?screen=start--phone&at=3', '#changes?screen=start--phone&at=end--phone']) {
      const { state, old } = read(hash)
      expect([writeState(state), old]).toEqual(['#screens?at=start--phone', true])
    }
    expect(read('#map?at=end--phone&screen=gone')).toMatchObject({ old: true, state: { view: 'map', at: 'end--phone' } })
    expect(read('#map').old).toBe(false)
  })

  test('a screen that is not in the atlas is chosen nowhere, and named', () => {
    for (const hash of ['#map?at=gone', '#screens?at=gone', '#screens?sheet=1&at=gone', '#map?screen=gone']) expect(read(hash)).toMatchObject({ gone: 'gone', state: { at: null } })
    for (const hash of ['#map', '#screens?at=end--phone', '#changes?screen=start--phone&at=gone']) expect(read(hash).gone).toBe(null)
    // Not for the address alone to say: the one may be gone since the earlier capture, the other is a step.
    expect(read('#changes?at=gone')).toMatchObject({ gone: null, state: { at: 'gone' } })
    expect(read('#stories/first?at=3').gone).toBe(null)
  })

  test('nonsense leads to the map, and an unknown screen or device to none', () => {
    expect(read('#nowhere/x?at=3').state).toMatchObject({ view: 'map', story: null })
    expect(read('#screens?at=gone&device=watch&sheet=2').state).toEqual({ ...START, view: 'screens' })
    expect(read('').state).toEqual(START)
  })
})
