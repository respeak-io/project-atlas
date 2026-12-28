import { describe, expect, test } from 'vitest'
import { anchor, doorOf } from '../src/engine/capture.mjs'
import { buildEdges, resolver } from '../src/engine/edges.mjs'

const screen = (/** @type {string} */ screen, /** @type {string} */ path, o = {}) => /** @type {any} */ ({ id: `${screen}--phone`, screen, device: 'phone', area: 'a', theme: 'light', actor: null, path, ...o })
const door = (/** @type {string} */ label, /** @type {string | null} */ href, x = 0) => /** @type {any} */ ({ kind: href === null ? 'button' : 'link', label, x, y: 0, w: 10, h: 10, href, to: null })

const seek = (/** @type {any[]} */ screens) => {
  const find = resolver(screens)
  return (/** @type {any} */ from, /** @type {string} */ href) => find(from, href)?.to ?? null
}

describe('which screen an address belongs to', () => {
  test('ids, queries, slashes, other origins', () => {
    const screens = [screen('list', '/games'), screen('game', '/games/a1b2c3d4e5'), screen('board', '/games/a1b2c3d4e5/board?tab=2'), screen('sorted', '/games?sort=name')]
    const find = resolver(screens, ['http://localhost:5173'])
    const from = (/** @type {string | null} */ href, at = screens[0]) => find(at, href)?.to ?? null
    expect(from('/games/')).toBe('list--phone')
    expect(from('/games?sort=name')).toBe('sorted--phone')
    expect(from('/games/99887766aa')).toBe('game--phone')
    expect(from('/games/new')).toBe(null)
    // A random id without a digit, on either side; a word is none.
    expect(from('/games/qosvvxchln')).toBe('game--phone')
    expect(seek([screen('board', '/g/uqosvvxchlni/board')])(screens[0], '/g/mz1lpl51qmzk/board')).toBe('board--phone')
    expect(from('/games/archived')).toBe(null)
    expect(from('./games/a1b2c3d4e5/board')).toBe('board--phone')
    expect(from('?sort=name', screens[0])).toBe('sorted--phone')
    expect(from('http://localhost:5173/games')).toBe('list--phone')
    expect(find(screens[2], '/games/a1b2c3d4e5')).toEqual({ to: 'game--phone', like: false })
    expect(find(screens[0], '/games/99887766aa')).toEqual({ to: 'game--phone', like: true })
    expect(find(screens[1], '/games?sort=date')).toEqual({ to: 'list--phone', like: true })
    // On the page itself: another order of it, another record of its kind.
    expect(from('?sort=date')).toBe(null)
    expect(from('/games/99887766aa', screens[1])).toBe(null)
    expect(from('https://example.org/games')).toBe(null)
    for (const nowhere of [null, '#top', 'mailto:a@b.c', 'javascript:void 0', 'http://[']) expect(from(nowhere)).toBe(null)
  })

  test('several screens on one address: the plain one, unless person or theme say otherwise', () => {
    const screens = [
      screen('home', '/'), screen('home-dialog', '/'), screen('home-admin', '/', { actor: 'admin' }), screen('home-dark', '/', { theme: 'dark' }),
      screen('page', '/p'), screen('page-admin', '/p', { actor: 'admin' }), { ...screen('home', '/'), id: 'home--tv', device: 'tv' },
    ]
    const find = seek(screens)
    expect(find(screens[4], '/')).toBe('home--phone')
    expect(find(screens[5], '/')).toBe('home-admin--phone')
    expect(find({ ...screens[4], theme: 'dark' }, '/')).toBe('home-dark--phone')
    expect(find({ ...screens[4], device: 'tv' }, '/')).toBe('home--tv')
  })

  test('a dialog comes last, then what was pressed on; the page itself comes first', () => {
    const screens = [
      screen('new', '/games', { state: 'dialog', actor: 'pro' }), screen('sorted', '/games', { state: 'pressed', actor: 'pro' }),
      screen('games', '/games', { actor: 'pro' }), screen('empty', '/games', { actor: 'free' }), screen('home', '/', { actor: 'pro' }),
      screen('only', '/new', { state: 'dialog' }), screen('asked', '/games?new', { state: 'dialog' }),
    ]
    const find = seek(screens)
    expect(find(screens[4], '/games')).toBe('games--phone')
    expect(find({ ...screens[4], actor: 'guest' }, '/games')).toBe('games--phone')
    expect(find({ ...screens[4], actor: 'free' }, '/games')).toBe('empty--phone')
    // One's own dialog rather than another person's page.
    expect(resolver([screens[0], screens[3]])({ ...screens[4], id: 'x' }, '/games')?.to).toBe('new--phone')
    expect(find(screens[0], '/games')).toBe('new--phone')
    expect(find(screens[1], '/games')).toBe('sorted--phone')
    expect(find(screens[4], '/new')).toBe('only--phone')
    expect(find(screens[4], '/games?new')).toBe('asked--phone')
  })

  test('a record only seen with a dialog open: the plain page of another one', () => {
    const screens = [screen('shift-new', '/tasks/22', { state: 'dialog' }), screen('task', '/tasks/11'), screen('list', '/tasks')]
    expect(resolver(screens)(screens[2], '/tasks/22')).toEqual({ to: 'task--phone', like: true })
    expect(resolver([screens[0], screens[2]])(screens[2], '/tasks/22')).toEqual({ to: 'shift-new--phone', like: false })
  })

  test('addresses behind the hash', () => {
    const screens = [screen('home', '/#/'), screen('user', '/#/users/12?x=1')]
    const find = seek(screens)
    expect(find(screens[0], '#/users/34')).toBe('user--phone')
    expect(find(screens[1], '/#/')).toBe('home--phone')
    expect(find(screens[0], '#section')).toBe(null)
  })
})

describe('edges', () => {
  test('a press wins over a link, both doors know where they lead', () => {
    const screens = [screen('a', '/a'), screen('b', '/b')]
    const spots = new Map([['a--phone', [door('Link', '/b'), door('Button', null, 50), door('Other', null, 90)]], ['b--phone', []]])
    const steps = [{ from: 'a--phone', to: 'b--phone', label: 'Button', rect: { x: 50, y: 0, w: 10, h: 10 } }, { from: 'a--phone', to: 'gone--phone' }, { from: 'a--phone', to: 'a--phone' }]
    expect(buildEdges(screens, spots, steps)).toEqual([
      { from: 'a--phone', to: 'b--phone', via: 'click', step: true, label: 'Button', rect: { x: 50, y: 0, w: 10, h: 10 }, count: 1, global: false },
    ])
    expect(spots.get('a--phone')?.map((s) => s.to)).toEqual(['b--phone', 'b--phone', null])
  })

  test('an exact link names the edge, one to another record is marked', () => {
    const screens = [screen('a', '/a'), screen('b', '/b/11'), screen('c', '/c/11')]
    const spots = new Map([['a--phone', [door('Other', '/b/22'), door('This', '/b/11', 50), door('Third', '/c/22')]]])
    const edges = buildEdges(screens, spots, [])
    expect(edges).toMatchObject([{ to: 'b--phone', label: 'This', rect: { x: 50 }, count: 2 }, { to: 'c--phone', label: 'Third', like: true }])
    expect(edges[0]).not.toHaveProperty('like')
    expect(spots.get('a--phone')?.map((s) => s.like)).toEqual([true, undefined, true])
  })

  test('a menu is what most screens of an area link to; a walked step is none', () => {
    const screens = [...'abcdefg'].map((id) => screen(id, `/${id}`))
    const spots = new Map(screens.map((s) => [s.id, s.id === 'a--phone' ? [door('B', '/b')] : [door('A', '/a')]]))
    const edges = buildEdges(screens, spots, [{ from: 'c--phone', to: 'a--phone' }])
    const by = Object.fromEntries(edges.map((e) => [`${e.from[0]}${e.to[0]}`, e]))
    expect(by.da.global).toBe(true)
    expect(by.ca).toMatchObject({ global: false, step: true, via: 'link' })
    expect(by.ab.global).toBe(false)
  })
})

describe('which press led away', () => {
  const spot = /** @type {any} */ ({ label: 'More', x: 1, y: 2, w: 3, h: 4 })
  const press = (/** @type {any} */ o) => ({ where: '/a', kind: 'button', label: 'x', spot: null, late: false, first: true, ...o })
  test('the last one, or what brought it up', () => {
    const more = press({ spot })
    expect(doorOf([more], '/a')).toBe(spot)
    expect(doorOf([more, press({ late: true }), press({ late: true })], '/a')).toBe(spot)
    expect(doorOf([more, press({})], '/a')).toBe(null)
    expect(doorOf([more, press({ where: '/b' })], '/a')).toBe(null)
    expect(doorOf([press({ late: true })], '/a')).toBe(null)
    expect(doorOf([], '/a')).toBe(null)
    // A field filled in on the next page, which is the one photographed. Not one on a page between.
    expect(doorOf([more, press({ where: '/b', field: true })], '/a', '/b')).toBe(spot)
    expect(doorOf([more, press({ where: '/b', field: true })], '/a', '/c')).toBe(null)
    expect(doorOf([more, press({ field: true })], '/a', '/a')).toBe(null)
  })
})

describe('a step whose picture was taken again', () => {
  const step = /** @type {any} */ ({ journey: 'j', device: 'phone', from: 'a', to: 'b', kind: 'button', label: 'Save', rect: { x: 0, y: 0, w: 10, h: 10 } })
  test('finds its button by what it says', () => {
    expect(anchor(step, [door('Save', null, 0)])).toBe(step)
    expect(anchor(step, [door('Save', null, 80), door('Save', null, 30)]).rect).toMatchObject({ x: 30 })
    expect(anchor(step, [door('Send', null)]).rect).toBe(null)
    expect(anchor({ ...step, rect: null }, [door('Save', null, 80)]).rect).toMatchObject({ x: 80 })
    // Two of them and no box to go by: nobody knows which.
    expect(anchor({ ...step, rect: null }, [door('Save', null, 80), door('Save', null, 30)]).rect).toBe(null)
  })
})
