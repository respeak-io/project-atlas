import { describe, expect, it } from 'vitest'
import type { Atlas, Screen } from './ctx'
import { isAbout, judge } from '../../src/verdict.mjs'

const screen = (name: string, journey: string | null = null, n = 0): Screen => ({
  id: `${name}--phone`, screen: name, device: 'phone', theme: 'light', area: 'a', group: '', title: name, actor: null, locale: 'en', path: `/${name}`,
  journey, n, size: { w: 390, h: 844 }, clipped: false, shot: '', thumb: '', page: null, spots: '', checks: null, notes: [],
})
const atlas = (screens: Screen[], more: Partial<Atlas> = {}): Atlas => ({
  format: 'atlas/2', product: 'P', locale: 'en', capturedAt: '2026-01-01', commit: 'abc', branch: 'main',
  devices: {}, areas: [], actors: {}, screens, edges: [], stories: [], findings: [], failed: [], ...more,
})
const states = (d: ReturnType<ReturnType<typeof judge>['diff']>) => Object.fromEntries(d.screens.map((s) => [s.id.replace('--phone', ''), s.state]))

describe('judge', () => {
  it('knows new and removed screens at once, and the rest as it is compared', () => {
    const j = judge(atlas([screen('a'), screen('b'), screen('old')]), atlas([screen('a'), screen('b'), screen('fresh')]))
    expect(j.pairs.map(([, s]) => s.id)).toEqual(['a--phone', 'b--phone'])
    expect(states(j.diff(new Map()))).toEqual({ fresh: 'new', old: 'removed' })
    const d = j.diff(new Map([['a--phone', { share: 0.05, ignored: 2 }], ['b--phone', { share: 0.06, ignored: 0 }]]))
    expect(states(d)).toEqual({ a: 'same', b: 'changed', fresh: 'new', old: 'removed' })
    expect(d.screens.slice(0, 2)).toEqual([{ id: 'a--phone', state: 'same', changed: 0.05, ignored: 2 }, { id: 'b--phone', state: 'changed', changed: 0.06 }])
    expect(d.unknown).toBeUndefined()
  })
  it('does not call a screen the same, new or removed when its journey broke off', () => {
    const failed = [{ journey: 'walk', device: 'phone', error: '' }]
    const [one, two, three] = [screen('one', 'walk'), screen('two', 'walk', 1), screen('three', 'walk', 2)]
    const later = judge(atlas([one, two, three]), atlas([one, two], { failed }))
    const d = later.diff(new Map([[one.id, { share: 0, ignored: 0 }], [two.id, { share: 9, ignored: 0 }]]))
    expect([states(d), d.unknown]).toEqual([{ two: 'changed' }, [one.id, three.id]])
    expect(judge(atlas([one], { failed }), atlas([one, two])).diff(new Map()).unknown).toEqual([two.id])
    // With one config for both states, a way that is not there yet is no accident of that capture.
    const same = judge(atlas([one], { failed }), atlas([one, two]), { sameConfig: true }).diff(new Map())
    expect([same.unknown, same.screens]).toEqual([undefined, [{ id: two.id, state: 'new', changed: 100, unreached: true }]])
    expect(judge(atlas([one, two]), atlas([one], { failed }), { sameConfig: true }).diff(new Map()).unknown).toEqual([two.id])
  })
})

describe('parts that screens share', () => {
  const part = (key: string, share: number, whole = share / 10) => ({ key, name: key, share, whole })
  const same = { share: 0, ignored: 0 }
  const names = ['a', 'b', 'c', 'd', 'e']
  const j = judge(atlas(names.map((n) => screen(n))), atlas(names.map((n) => screen(n))))
  const told = (by: Record<string, { share: number; ignored: number; parts?: ReturnType<typeof part>[] }>) => j.diff(new Map(Object.entries(by).map(([n, f]) => [`${n}--phone`, f])))

  it('are one entry, and the screens are the same but for what else differs', () => {
    const d = told({ a: { ...same, parts: [part('footer', 3)] }, b: { share: 7, ignored: 0, parts: [part('footer', 5), part('header', 0)] }, c: { ...same, parts: [part('footer', 0)] } })
    expect(d.shared).toEqual([{ key: 'footer', name: 'footer', device: 'phone', screens: ['a--phone', 'b--phone'], changed: 5 }])
    expect(d.screens).toEqual([
      { id: 'a--phone', state: 'same', changed: 0, parts: ['footer'] }, { id: 'b--phone', state: 'changed', changed: 7, parts: ['footer'] }, { id: 'c--phone', state: 'same', changed: 0 },
    ])
  })
  it('need two screens, and half of those that have them; before that they are the screen’s own', () => {
    const [on, off] = [{ share: 1, ignored: 0, parts: [part('header', 20)] }, { ...same, parts: [part('header', 0)] }]
    const one = told({ a: on, b: off })
    expect([one.shared, one.screens[0]]).toEqual([undefined, { id: 'a--phone', state: 'changed', changed: 3 }])
    // The same answer grows while the viewer compares.
    expect(told({ a: on }).shared).toBeUndefined()
    expect(told({ a: on, b: on }).shared).toHaveLength(1)
    expect(told({ a: on, b: on, c: off, d: off }).shared).toHaveLength(1)
    const few = told({ a: on, b: on, c: off, d: off, e: off })
    expect([few.shared, states(few)]).toEqual([undefined, { a: 'changed', b: 'changed', c: 'same', d: 'same', e: 'same' }])
    // Screens without the part have no say.
    expect(told({ a: on, b: on, c: same, d: same, e: same }).shared).toHaveLength(1)
  })
  it('belong to one device', () => {
    const wide = (s: Screen): Screen => ({ ...s, id: `${s.screen}--desktop`, device: 'desktop' })
    const all = atlas([screen('a'), wide(screen('a')), screen('b'), wide(screen('b'))])
    const d = judge(all, all).diff(new Map(all.screens.map((s) => [s.id, { ...same, parts: [part('header', s.device === 'phone' || s.screen === 'a' ? 9 : 0)] }])))
    expect(d.shared?.map((p) => [p.device, p.screens])).toEqual([['phone', ['a--phone', 'b--phone']]])
    expect(d.screens.find((s) => s.id === 'a--desktop')).toEqual({ id: 'a--desktop', state: 'changed', changed: 0.9 })
  })
  it('say of a screen whose journey broke off that its picture is new', () => {
    const steps = names.map((n, i) => screen(n, 'walk', i))
    const lost = judge(atlas(steps), atlas(steps, { failed: [{ journey: 'walk', device: 'phone', error: '' }] }))
    const found = new Map(names.map((n, i) => [`${n}--phone`, { ...same, parts: [part('footer', i < 2 ? 4 : 0)] }]))
    const d = lost.diff(found)
    expect([states(d), d.unknown]).toEqual([{ a: 'same', b: 'same' }, ['c--phone', 'd--phone', 'e--phone']])
    expect(d.shared?.[0].screens).toEqual(['a--phone', 'b--phone'])
  })
})

it('takes a diff.json only for the two captures it was made of', () => {
  const [a, b] = [atlas([], { capturedAt: '1' }), atlas([], { capturedAt: '2' })]
  const d = judge(a, b).diff(new Map())
  expect(isAbout(d, a, b)).toBe(true)
  expect([isAbout(d, b, a), isAbout(d, a, { ...b, commit: null }), isAbout({ ...d, before: undefined as never }, a, b)]).toEqual([false, false, false])
  for (const flawed of [null, { ...d, screens: undefined }, { ...d, screens: [null] }, { ...d, unknown: {} }, { ...d, shared: {} }, { ...d, shared: [null] }, { ...d, shared: [{ key: 'a', name: 'A' }] }, { ...d, commits: [null] }, { ...d, screens: [{ id: 'a', state: 'new', changed: 1, by: [{ commits: [5] }] }] }]) expect(isAbout(flawed, a, b)).toBe(false)
})
