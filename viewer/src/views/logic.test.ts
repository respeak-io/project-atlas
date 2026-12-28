import { describe, expect, it } from 'vitest'
import type { Atlas, Commit, Diff, Edge, Part, Screen, Shared, Spot, Story } from '../ctx'
import { ago, bands, brief, briefly, causesOf, type Change, changesOf, cropTop, doorsOf, firstPlace, framesOf, groupOf, idle, joined, leftOut, markCells, missingFrom, overlaid, pairOf, partAt, pickChanges, pickShared, readAt, sectionsOf, measures, shape, shut, stepsOf, tidied, variants, varyOnBoth, widen, wordsOf } from './logic'

const screen = (id: string, more: Partial<Screen> = {}): Screen => {
  const [name, device] = id.split('--')
  return {
    id, screen: name, device, theme: 'light', area: 'a', group: '', title: name, actor: null, locale: 'en', path: `/${name}`,
    journey: null, n: 0, size: { w: 390, h: 844 }, clipped: false, shot: `${id}.png`, thumb: '', page: null, spots: '', checks: null, notes: [], ...more,
  }
}
const edge = (from: string, to: string, more: Partial<Edge> = {}): Edge => ({
  from, to, via: 'click', step: true, label: 'Go', rect: { x: 1, y: 2, w: 3, h: 4 }, count: 1, global: false, ...more,
})
const atlas = (screens: Screen[]): Atlas => ({
  format: 'atlas/2', product: 'P', locale: 'en', capturedAt: '2026-01-01', commit: null, branch: null,
  devices: {}, areas: [], actors: {}, screens, edges: [], stories: [], findings: [], failed: [],
})

describe('variants', () => {
  it('finds other devices, and a dark twin by its name', () => {
    const all = [screen('home--desktop'), screen('home--phone'), screen('home-dark--phone', { theme: 'dark' }), screen('tasks-dark--phone', { theme: 'dark' })]
    const v = variants(all, all[1])
    expect(v.devices.map((s) => s.id)).toEqual(['home--desktop', 'home--phone'])
    expect(v.themes.map((s) => s.id)).toEqual(['home--phone', 'home-dark--phone'])
  })
})

describe('doors', () => {
  const s = screen('a--phone')
  const spot = { kind: 'link' as const, label: 'x', x: 0, y: 0, w: 10, h: 10, href: '/b', to: 'b--phone' }
  it('tells a walked one from an address, and adds a click the page did not list', () => {
    const outs = [edge(s.id, 'b--phone', { rect: { x: 0, y: 0, w: 10, h: 10 } }), edge(s.id, 'c--phone', { rect: { x: 50, y: 50, w: 5, h: 5 } })]
    const doors = doorsOf(s, [spot, { ...spot, x: 20 }, { ...spot, y: 30, to: null }, { ...spot, y: 60, to: s.id }], outs, () => true)
    expect(doors.map((d) => d.kind).sort()).toEqual(['here', 'link', 'unknown', 'walked', 'walked'])
    const small = doors.find((d) => d.to === 'c--phone')!
    expect(small.over).toBe(4)
    expect(doors.map((d) => d.y)).toEqual([0, 0, 30, 50, 60])
  })
  it('says when a link leads to a page of the kind, not to that very one', () => {
    expect(doorsOf(s, [{ ...spot, like: true }, { ...spot, y: 20 }], [], () => true).map((d) => d.like)).toEqual([true, false])
  })
  it('does not offer a screen that is not there', () => {
    expect(doorsOf(s, [spot], [], () => false)[0]).toMatchObject({ kind: 'unknown', to: null })
  })
  it('leaves out a skip link that waits outside, and knows a jump on the page', () => {
    expect(doorsOf(s, [{ ...spot, y: -40 }, { ...spot, to: null, href: '#top' }], [], () => true).map((d) => d.kind)).toEqual(['here'])
  })
  it('names each page nobody captured once, and none that is not of this app', () => {
    const spot = (label: string, href: string | null, y: number) => ({ kind: 'link', label, x: 1, y, w: 10, h: 10, href, to: null }) as unknown as Spot
    const doors = doorsOf(s, [spot('Felt', '/felt#lane-2', 40), spot('Felt too', '/felt?x=1', 60), spot('Mail', 'mailto:a@b.c', 70), spot('Out', 'https://example.org/x', 80), spot('Out too', '//example.org/x', 90), spot('Here', '#top', 95), spot('Button', null, 99), spot('Picture', '/img/a.png', 99), spot('German', '/?lang=de', 100)], [], () => false, (path) => path === '/')
    expect(missingFrom(doors)).toEqual([{ path: '/felt', label: 'Felt', y: 40 }])
    expect(doors.at(-1)!.why).toMatch(/another state/)
  })
  it('says why a door is shut', () => {
    expect(shut({ href: null }, []).why).toMatch(/Nobody has opened/)
    expect(shut({ href: 'https://example.org/x' }, []).why).toMatch(/outside the app, to example.org/)
    expect(shut({ href: '/x' }, ['b--phone'])).toMatchObject({ why: expect.stringMatching(/not captured/), maybe: [] })
  })
  it('does not call a button unopened when the capture went on from here', () => {
    const lost = edge(s.id, 'b--phone', { via: null, label: null, rect: null })
    const doors = doorsOf(s, [{ ...spot, kind: 'button', href: null, to: null }], [lost, edge(s.id, 'gone--phone', { via: null, rect: null })], (id) => id === 'b--phone')
    expect(doors[0]).toMatchObject({ kind: 'unknown', to: null, maybe: ['b--phone'], why: expect.stringMatching(/did not record/) })
  })
})

describe('cropTop', () => {
  it('stays at the top while the button is in view, and never runs past the end', () => {
    expect(cropTop({ x: 0, y: 100, w: 10, h: 10 }, 5000, 800)).toBe(0)
    expect(cropTop({ x: 0, y: 4980, w: 10, h: 10 }, 5000, 800)).toBe(4200)
    const top = cropTop({ x: 0, y: 2000, w: 10, h: 40 }, 5000, 800)
    expect(top).toBeLessThan(2000)
    expect(top + 800).toBeGreaterThan(2040)
  })
})

describe('stepsOf', () => {
  const all = new Map([screen('a--phone'), screen('b--phone'), screen('c--phone'), screen('a--desktop'), screen('c--desktop')].map((s) => [s.id, s]))
  const story: Story = { id: 's', title: '', who: '', goal: '', device: 'phone', steps: ['a--phone', 'b--phone', 'c--phone'], draft: false }
  const edges = [edge('a--phone', 'b--phone'), edge('b--phone', 'c--phone', { via: null, rect: null })]
  const run = (d: string) => stepsOf(story, d, (id) => all.get(id), (id) => edges.filter((e) => e.from === id))
  it('has an edge only where the press was seen', () => expect(run('phone').map((s) => !!s.edge)).toEqual([true, false, false]))
  it('says which screens another device lacks', () => expect(run('desktop').map((s) => s.shown?.id ?? null)).toEqual(['a--desktop', null, 'c--desktop']))
})

describe('changes', () => {
  const now = [screen('a--phone'), screen('b--phone', { area: 'b' }), screen('n--phone')]
  const diff: Diff = {
    format: 'atlas-diff/2', before: { capturedAt: '', commit: null, branch: null }, after: { capturedAt: '', commit: null, branch: null },
    screens: [
      { id: 'a--phone', state: 'changed', changed: 0.4 }, { id: 'b--phone', state: 'changed', changed: 30 },
      { id: 'n--phone', state: 'new', changed: 100 }, { id: 'gone--phone', state: 'removed', changed: 100 }, { id: 'x--phone', state: 'same', changed: 0 },
    ],
  }
  const all = changesOf(diff, (id) => now.find((s) => s.id === id), atlas([screen('gone--phone')]))
  const pick = { area: null, device: null, among: null, noted: null, order: 'size' as const }
  it('knows a removed screen from the earlier atlas', () => expect(all.map((c) => c.state)).toEqual(['changed', 'changed', 'new', 'removed']))
  it('puts small ones last, behind new and removed ones', () => {
    const r = pickChanges(all, pick, ['a', 'b'])
    expect(r.rows.map((c) => c.id)).toEqual(['b--phone', 'n--phone', 'gone--phone', 'a--phone'])
    expect(r.rows.map(groupOf)).toEqual(['worth', 'new', 'removed', 'barely'])
    expect([r.total, r.counts.get('a'), r.counts.get('b')]).toEqual([4, 3, 1])
  })
  it('goes area by area, and in each from the largest to the smallest', () => {
    expect(pickChanges(all, { ...pick, order: 'area' }, ['b', 'a']).rows.map((c) => c.id)).toEqual(['b--phone', 'n--phone', 'gone--phone', 'a--phone'])
  })
  it('lists a screen whose picture cannot be read, and one nobody knows about, wherever it still is', () => {
    const r = pickChanges(changesOf({ ...diff, unknown: ['gone--phone', 'nowhere--phone'], screens: diff.screens.slice(0, 3) }, (id) => now.find((s) => s.id === id), atlas([screen('gone--phone')]), ['a--phone']), pick, ['a', 'b'])
    expect(r.rows.map((c) => c.state)).toEqual(['changed', 'new', 'broken', 'unknown', 'changed'])
  })
  it('counts every area also when one is chosen', () => {
    const r = pickChanges(all, { ...pick, area: 'b' }, ['a', 'b'])
    expect(r.rows).toHaveLength(1)
    expect(r.counts.get('a')).toBe(3)
  })
})

describe('parts that many screens share', () => {
  const all = [screen('a--phone'), screen('b--phone', { area: 'b' }), screen('a--desktop')]
  const at = (id: string) => all.find((s) => s.id === id)
  const foot = (device: string, more: Partial<Shared> = {}): Shared => ({ key: 'footer.x', name: 'Footer', device, screens: all.filter((s) => s.device === device).map((s) => s.id), changed: 8, ...more })
  const shared = [foot('phone', { by: [{ commits: ['one'] }] }), foot('desktop', { changed: 20, by: [{ commits: ['two'] }] }), { ...foot('desktop'), key: 'nav', name: 'Menu' }]
  const pick = { area: null, device: null, among: null, noted: null, order: 'size' as const }

  it('are one entry on several devices', () => {
    expect(joined(shared)).toMatchObject([{ key: 'footer.x', screens: ['a--phone', 'b--phone', 'a--desktop'], changed: 20, by: [{ commits: ['one'] }, { commits: ['two'] }] }, { key: 'nav', screens: ['a--desktop'] }])
  })
  it('follow the filters with the screens they are on, and are counted once', () => {
    const r = pickShared(shared, { ...pick, area: 'b' }, at)
    expect(r.shared.map((s) => s.screens)).toEqual([['b--phone']])
    expect([[...r.counts], r.total]).toEqual([[['a', 2], ['b', 1]], 2])
    expect(pickShared(shared, { ...pick, device: 'phone' }, at).shared).toHaveLength(1)
    expect(pickShared(shared, { ...pick, among: new Set() }, at)).toMatchObject({ shared: [], total: 0 })
  })
  it('have an address no screen can have', () => {
    expect(readAt(partAt('a--phone', 'nav/main.x'))).toEqual({ id: 'a--phone', part: 'nav/main.x' })
    expect(readAt('a--phone')).toEqual({ id: 'a--phone', part: null })
    expect(readAt('/nav')).toEqual({ id: null, part: 'nav' })
    expect(readAt(null)).toEqual({ id: null, part: null })
  })
})

describe('by commit', () => {
  const commit = (sha: string): Commit => ({ sha, subject: `Subject ${sha}`, author: 'A', at: '2026-12-01T10:00:00Z' })
  const commits = ['one', 'two', 'three', 'idle'].map(commit)
  const by = (...x: string[][]) => x.map((c) => ({ commits: c }))
  const change = (id: string, more: Partial<Change> = {}): Change => ({ id, state: 'changed', changed: 3, screen: screen(id), ...more })
  const foot = (device: string, sha: string): Shared => ({ key: 'footer', name: 'Footer', device, screens: [`a--${device}`], changed: 1, by: by([sha]) })
  const names = (x: ReturnType<typeof sectionsOf>) => x.map((s) => [typeof s.about === 'object' && 'commits' in s.about ? s.about.commits.map((c) => c.sha).join('+') : s.about, s.rows.map((r) => r.id)])

  it('has the newest first, a screen under each commit that changed it, then one of several, and last what nobody looked up', () => {
    const changes = [change('a--phone', { by: by(['one'], ['three'], ['one']) }), change('b--phone', { by: by(['one', 'two']) }), change('c--phone'), change('d--phone', { state: 'broken' }), change('e--phone', { by: [] })]
    expect(names(sectionsOf(changes, [foot('phone', 'one'), foot('desktop', 'two')], commits, 'commit'))).toEqual([
      ['three', ['a--phone']], ['two', ['/footer']], ['one', ['/footer', 'a--phone']], ['two+one', ['b--phone']], ['open', ['c--phone', 'e--phone']], ['broken', ['d--phone']],
    ])
  })
  it('gives a part only the screens this commit changed it on', () => {
    const [two, one] = sectionsOf([], [foot('phone', 'one'), foot('desktop', 'two')], commits, 'commit')
    expect([two.rows[0].part?.screens, one.rows[0].part?.screens]).toEqual([['a--desktop'], ['a--phone']])
  })
  it('puts the shared parts on top in the other orders', () => {
    const changes = [change('a--phone'), change('b--phone', { changed: 0.1 })]
    expect(names(sectionsOf(changes, [foot('phone', 'one')], commits, 'size'))).toEqual([['shared', ['/footer']], ['worth', ['a--phone']], ['barely', ['b--phone']]])
    expect(sectionsOf(changes, [foot('phone', 'one')], commits, 'area').map((s) => s.about)).toEqual(['shared', { area: 'a' }])
  })
  it('names a commit that the comparison does not list by its number', () => {
    expect(causesOf(by(['0123456789ab']), commits)[0][0]).toMatchObject({ sha: '0123456789ab', subject: '01234567' })
  })
  it('says which commits changed nothing, but only when every change was looked up', () => {
    const changes = [change('a--phone', { by: by(['one'], ['two', 'three']) })]
    expect(idle(changes, [], commits).map((c) => c.sha)).toEqual(['idle'])
    expect(idle([...changes, change('b--phone')], [], commits)).toEqual([])
    expect(idle([], [], commits)).toEqual([])
  })
  it('tells how long ago', () => {
    const now = Date.parse('2026-12-27T12:00:00Z')
    expect(['2026-12-27T11:59:40Z', '2026-12-27T11:59:00Z', '2026-12-27T09:30:00Z', '2026-12-25T11:00:00Z', '2026-12-10T11:00:00Z', 'soon', ''].map((x) => ago(x, now)))
      .toEqual(['just now', '1 minute ago', '2 hours ago', '2 days ago', '2 weeks ago', '', ''])
  })
})

describe('two pictures without the parts they share', () => {
  const part = (key: string, y: number, h: number, w = 390): Part => ({ key, name: key, x: 0, y, w, h })
  const was = screen('a--phone', { size: { w: 390, h: 1000 }, parts: [part('header.a', 0, 50), part('footer', 900, 100)], varies: [{ x: 5, y: 60, w: 10, h: 10 }] })
  const now = screen('a--phone', { size: { w: 390, h: 1040 }, parts: [part('header.a', 0, 80), part('footer', 930, 110)] })

  it('has room where a header got higher, so that the page below lies on itself', () => {
    const o = overlaid(was, now, ['header.a', 'footer'])
    expect(o.gaps).toEqual([[{ at: 50, by: 30 }, { at: 1000, by: 10 }], []])
    expect(o.size).toEqual({ w: 390, h: 1040 })
    // The time moves with the page, and both headers and footers cover the same.
    expect(o.boxes.map((r) => [r.y, r.h])).toEqual([[90, 10], [0, 80], [930, 110], [0, 80], [930, 110]])
    expect([0, 40, 60, 90, 1040].map((y) => o.home(0, y))).toEqual([0, 40, 50, 60, 1000])
    expect(o.home(1, 90)).toBe(90)
  })
  it('works the other way round, and for a header that is new', () => {
    expect(overlaid(now, was, ['header.a']).gaps).toEqual([[], [{ at: 50, by: 30 }]])
    const bare = screen('a--phone', { size: { w: 390, h: 950 }, parts: [part('footer', 850, 100)] })
    expect(overlaid(bare, was, ['header.a', 'footer']).gaps).toEqual([[{ at: 0, by: 50 }], []])
  })
  it('does not count what a short page has left below its footer', () => {
    const short = (h: number, head: number, foot: number) => screen('a--phone', { size: { w: 390, h }, parts: [part('header', 0, head), part('footer', 600 + head, foot)] })
    const [a, b, c] = [short(844, 60, 100), short(860, 90, 170), short(844, 60, 130)]
    expect(overlaid(a, b, ['header', 'footer']).boxes.at(-1)).toEqual({ x: 0, y: 860, w: 390, h: 844 + 30 + 70 - 860 })
    expect(overlaid(a, c, ['footer']).boxes.at(-1)).toEqual({ x: 0, y: 844, w: 390, h: 30 })
    // A page that went on without a footer did get longer.
    expect(overlaid(a, short(900, 90, 100), ['header']).boxes).toHaveLength(2)
  })
  it('leaves the page alone for a menu at its side, and without shared parts', () => {
    const [a, b] = [500, 700].map((h) => screen('a--phone', { parts: [part('nav', 0, h, 90)] }))
    expect(overlaid(a, b, ['nav'])).toMatchObject({ gaps: [[], []], boxes: [{ h: 500 }, { h: 700 }] })
    // On this screen alone: room for what is below it, and it still counts.
    expect(overlaid(was, now, [], ['header', 'header.b', 'footer']).boxes.length).toBeLessThan(overlaid(was, now, ['header', 'header.b', 'footer']).boxes.length)
    expect(overlaid(was, now)).toMatchObject({ gaps: [[], []], boxes: [{ y: 60 }] })
  })
  it('knows a header whose class was renamed, unless there are two', () => {
    const renamed = screen('a--phone', { parts: [part('header.b', 0, 80)] })
    expect(pairOf(was, renamed, 'header.b').map((p) => p?.key)).toEqual(['header.a', 'header.b'])
    expect(pairOf(was, { ...renamed, parts: [part('header.b', 0, 80), part('header.c', 90, 10)] }, 'header.b')[0]).toBeUndefined()
  })
})

describe('what is left out', () => {
  const clock = { x: 10, y: 10, w: 40, h: 20 }
  const code = { x: 100, y: 300, w: 80, h: 80 }
  it('is under the boxes of both pictures, and a time a little wider is still one', () => {
    const [was, now] = [screen('a--phone', { varies: [clock] }), screen('a--phone', { varies: [{ ...clock, w: 44 }, code, { ...code, y: 900 }] })]
    expect(leftOut(was, now)).toMatchObject({ places: 2, boxes: [clock, { ...clock, w: 44 }, code] })
    expect(leftOut(screen('a--phone'), now).places).toBe(2)
    expect(leftOut(screen('a--phone'), screen('a--phone'))).toEqual({ boxes: [], places: 0 })
  })
  it('becomes one shape in shares of the picture', () => {
    expect(shape([{ x: 10, y: 50, w: 20, h: 100 }], { w: 100, h: 200 })).toBe('polygon(nonzero, 0 0, 10% 25%, 30% 25%, 30% 75%, 10% 75%, 10% 25%, 0 0)')
  })
  it('between two screens is only what both have at that place', () => {
    expect(varyOnBoth([clock], [{ ...clock, w: 44 }, code])).toEqual([clock, { ...clock, w: 44 }])
    expect(varyOnBoth(undefined, [code])).toEqual([])
  })
})

describe('measures', () => {
  const checks = { violations: [], unsure: [], overflow: 0, smallText: [], headings: [] }
  it('says which way a number went, and does not judge the height', () => {
    const was = screen('a--phone', { checks: { ...checks, overflow: 12 } })
    const now = screen('a--phone', { checks: { ...checks, smallText: [{ at: 'p', px: 9, text: 'x' }] }, size: { w: 390, h: 2000 } })
    expect(measures(was, now).map((m) => [m.name, m.was, m.now, m.turn])).toEqual([
      ['Broken rules', '0', '0', 0], ['Texts under 12 px', '0', '1', -1], ['Wider than the screen', '12 px', '0 px', 1], ['Page height', '844 px', '2000 px', 0],
    ])
    expect(measures(screen('a--phone'), screen('a--phone'))).toEqual([])
  })
})

describe('differing pixels', () => {
  const strip = (w: number, h: number, on: [number, number][]) => {
    const d = new Uint8ClampedArray(w * h * 4).fill(255)
    for (const [x, y] of on) d[(y * w + x) * 4] = 0
    return d
  }
  it('marks the cell a pixel falls in, counted from the strip', () => {
    const cells = new Uint8Array(4 * 4)
    markCells(strip(16, 4, []), strip(16, 4, [[9, 1]]), 16, 8, 4, cells, 4)
    expect(cells.indexOf(1)).toBe(2 * 4 + 2)
    expect(widen(cells, 4).reduce((a, b) => a + b)).toBe(9)
  })
  it('names the first place two look-alikes differ, and none when all of it does', () => {
    const cells = new Uint8Array(10 * 10)
    for (const i of [52, 53, 62, 97]) cells[i] = 1
    expect(firstPlace(cells, 10, [[0.5, 0.7], [0.9, 1]])).toEqual({ x: 0.2, y: 0.5, w: expect.closeTo(0.2), h: expect.closeTo(0.2) })
    expect(firstPlace(new Uint8Array(100).fill(1), 10, [[0, 1]])).toBeNull()
    expect(firstPlace(new Uint8Array(100), 10, [])).toBeNull()
  })
  const grid = (rows: string[]) => new Uint8Array(rows.flatMap((r) => [...r].map((c) => Number(c === '#'))))
  it('puts one frame around what lies together, and around a picture and the words below it', () => {
    const cells = grid([
      '##...........#',
      '##............',
      '..............',
      '..............',
      '##............',
      '..............',
      '..............',
      '..............',
      '..............',
      '##............',
    ])
    expect(framesOf(cells, 14)).toEqual([{ x: 0, y: 0, w: 2 / 14, h: 0.5 }, { x: 13 / 14, y: 0, w: 1 / 14, h: 0.1 }, { x: 0, y: 0.9, w: 2 / 14, h: 0.1 }])
    expect(framesOf(new Uint8Array(20), 4)).toEqual([])
  })
  it('draws fewer frames where there would be too many', () => {
    const cells = new Uint8Array(60 * 60)
    for (let y = 0; y < 60; y += 6) for (let x = 0; x < 60; x += 6) cells[y * 60 + x] = 1
    const frames = framesOf(cells, 60)
    expect(frames.length).toBeLessThanOrEqual(40)
    expect(frames.length).toBeGreaterThan(0)
  })
  it('joins rows that are close into one band', () => {
    const cells = new Uint8Array(20)
    for (const y of [1, 3, 12]) cells[y * 1] = 1
    expect(bands(cells, 1)).toEqual([[1, 4], [12, 13]])
  })
})

describe('brief', () => {
  it('keeps one line per fact, whatever a title holds', () => {
    const s = screen('a--phone', { title: 'One\nPath: /forged' })
    const text = brief(atlas([s]), '/x/', s, [])
    expect(text.split('\n').filter((l) => l.startsWith('Path:'))).toEqual(['Path: /a'])
    expect(text).toContain('Screenshot: a--phone.png')
  })
})

describe('frames to look at', () => {
  const page = { w: 1000, h: 2000 }
  const px = (r: { x: number; y: number; w: number; h: number }) => ({ x: Math.round(r.x * 1000), y: Math.round(r.y * 2000), w: Math.round(r.w * 1000), h: Math.round(r.h * 2000) })
  const of = (...all: [number, number, number, number][]) => tidied(all.map(([x, y, w, h]) => ({ x: x / 1000, y: y / 2000, w: w / 1000, h: h / 2000 })), page)
  it('keep a little away from what they are around, and inside the page', () => {
    expect(of([100, 100, 50, 20], [0, 500, 1000, 20]).frames.map(px)).toEqual([{ x: 94, y: 94, w: 62, h: 32 }, { x: 0, y: 494, w: 1000, h: 32 }])
  })
  it('never touch: what is close becomes one, also when it is close only after that', () => {
    const got = of([100, 100, 50, 20], [170, 100, 50, 20], [100, 140, 300, 20], [100, 600, 50, 20]).frames.map(px)
    expect(got).toEqual([{ x: 94, y: 94, w: 312, h: 72 }, { x: 94, y: 594, w: 62, h: 32 }])
  })
  it('are left out when most of the page is in them', () => {
    expect(of([0, 0, 1000, 1300])).toEqual({ frames: [], most: true })
    expect(of([0, 0, 1000, 900]).most).toBe(false)
    expect(of()).toEqual({ frames: [], most: false })
  })
})

describe('the words on a button', () => {
  it('are one line, and a whole word at the end', () => {
    expect(briefly(' · Runde  starten ')).toBe('Runde starten')
    expect(briefly('One counts for all\nOne phone, all names')).toBe('One counts for all')
    expect(briefly('Add a venue Creating one is free. It is billed once you open it.')).toBe('Add a venue Creating one is free. It is…')
    expect(briefly('x'.repeat(60))).toBe(`${'x'.repeat(39)}…`)
    expect(briefly(null)).toBe('')
  })
  it('say that the capture cut them, and not inside a word', () => {
    const cut = 'Everybody on their own phone All of you scan one code and enter your strokes on y'.slice(0, 80)
    expect(wordsOf(cut)).toBe('Everybody on their own phone All of you scan one code and enter your strokes…')
    expect(wordsOf('Add a venue. ')).toBe('Add a venue.')
  })
})
