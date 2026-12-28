/** Which commit changed which screen: by halving the commits between two captures, for all screens together. */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { compare } from './compare.mjs'

/**
 * @typedef {import('./format.mjs').Atlas} Atlas
 * @typedef {import('./format.mjs').Diff} Diff
 * @typedef {{ from: number, to: number, look?: number }} Stretch  one change: between these two states, so by one of the commits after `from`, up to `to`. `look`: the state that shows how it was before, when that is not `from`
 * @typedef {{ screen: string, key?: string }} Item  a screen's own part, or with `key` a shared part, looked for on this screen
 * @typedef {{ dir: string, atlas: Atlas }} Taken  a capture of one state
 */

/** Nobody can say how this state looked. */
export const LOST = Symbol('lost')

/**
 * State 0 is the earlier capture, `last` the later one, and in between is one state for each commit. A
 * state is visited at most once: whoever could need it later is among those it is visited for.
 * @template T
 * @param {{
 *   items: T[], last: number, found: Map<T, Stretch[]>,
 *   visit: (at: number, items: T[], left: number) => Promise<void>,
 *   same: (item: T, a: number, b: number) => Promise<boolean | typeof LOST> }} o
 *   `found`: gets the changes of each item once all of them are known, so a search that is stopped
 *   leaves only what is true. `left`: how many states may still follow. `same`: LOST when `b` is.
 */
export async function search({ items, last, found, visit, same }) {
  const work = items.map((item) => ({ item, open: [{ from: 0, to: last }], done: /** @type {Stretch[]} */ ([]), lost: /** @type {Set<number>} */ (new Set()) }))
  const inside = (/** @type {typeof work[0]} */ w, /** @type {Stretch} */ s) => Array.from({ length: s.to - s.from - 1 }, (_, i) => s.from + 1 + i).filter((i) => !w.lost.has(i))
  for (;;) {
    /** How well a state divides what is still open, all items added up. @type {Map<number, number>} */
    const worth = new Map()
    for (const w of work) {
      if (found.has(w.item)) continue
      w.open = w.open.filter((s) => inside(w, s).length || !w.done.push(s))
      if (!w.open.length) found.set(w.item, w.done.sort((a, b) => a.from - b.from))
      for (const s of w.open) for (const i of inside(w, s)) worth.set(i, (worth.get(i) ?? 0) + Math.min(i - s.from, s.to - i) / (s.to - s.from))
    }
    if (!worth.size) return
    const at = [...worth].reduce((a, b) => (b[1] > a[1] + 1e-9 ? b : a))[0]
    const here = work.filter((w) => w.open.some((s) => s.from < at && at < s.to))
    await visit(at, here.map((w) => w.item), worth.size - 1)
    for (const w of here) {
      const s = /** @type {Stretch} */ (w.open.find((s) => s.from < at && at < s.to))
      const sides = [{ from: s.from, to: at }, { from: at, to: s.to }]
      const alike = [await same(w.item, s.from, at), await same(w.item, s.to, at)]
      if (alike.includes(LOST)) {
        w.lost.add(at)
        continue
      }
      w.open = w.open.filter((o) => o !== s)
      const differ = sides.filter((_, i) => !alike[i])
      // Two halves too small to count that only count together.
      if (differ.length) w.open.push(...differ)
      else w.done.push(s)
    }
  }
}

/** A part counts as shared when it differs on more than one screen, however few screens there are. */
const TWINS = 2

/** What is left of a part's key when somebody renames its class or id: `differ` takes the only one of a kind for the same. */
const kind = (/** @type {string} */ key) => key.split(/[.#:]/)[0]

/**
 * Two captures of a few screens, compared so that a screen's own difference and those of its shared parts
 * stay apart: with one screen alone, a new footer would count as the screen's own.
 * @param {Taken} a @param {Taken} b @param {string[]} ids screens both have @param {string} dir an empty folder
 * @returns {Promise<Map<string, { own: boolean, parts: Set<string> }>>}
 */
export async function apart(a, b, ids, dir) {
  const [x, y] = [a, b].map((side) => new Map(side.atlas.screens.map((s) => [s.id, s])))
  const shot = (/** @type {Taken} */ side, /** @type {import('./format.mjs').Screen | undefined} */ s) => readFileSync(join(side.dir, s?.shot ?? ''))
  // Mostly the same file, and then no browser has to start.
  const differ = ids.filter((id) => !shot(a, x.get(id)).equals(shot(b, y.get(id))))
  const found = new Map(ids.map((id) => [id, { own: false, parts: /** @type {Set<string>} */ (new Set()) }]))
  if (!differ.length) return found
  const twin = (/** @type {string} */ id, /** @type {number} */ n) => `twin-${n}-${id}`
  const sides = [a, b].map(({ dir: from, atlas }, i) => {
    const to = join(dir, i ? 'b' : 'a')
    const screens = atlas.screens.filter((s) => differ.includes(s.id)).flatMap((s) => {
      mkdirSync(dirname(join(to, s.shot)), { recursive: true })
      cpSync(join(from, s.shot), join(to, s.shot))
      return Array.from({ length: TWINS }, (_, n) => ({
        ...s, id: twin(s.id, n), screen: twin(s.screen, n), journey: null, n: 0,
        ...(s.parts ? { parts: s.parts.map((p) => ({ ...p, key: `${p.key} ${s.id}` })) } : {}),
      }))
    })
    writeFileSync(join(to, 'atlas.json'), JSON.stringify({ ...atlas, screens, edges: [], stories: [], findings: [], failed: [] }))
    return to
  })
  const diff = await compare(sides[0], sides[1])
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  for (const id of differ) {
    const s = diff.screens.find((x) => x.id === twin(id, 0))
    found.set(id, { own: !!s && s.state !== 'same', parts: new Set((s?.parts ?? []).map((k) => k.slice(0, -id.length - 1))) })
  }
  return found
}

/**
 * @param {{
 *   diff: Diff, first: Taken, last: Taken, states: (Taken | null)[], dir: string,
 *   found: Map<Item, Stretch[]>, items: Item[],
 *   take: (at: number, only: string[] | null, left: number, ids: { id: string, journey: string }[]) => Promise<Taken | null> }} o
 *   `states`: what is known already. The first is null when these commits do not start at the earlier
 *   capture. The rest is asked from `take` with the ids of journeys to walk, or
 *   null for all, and the screens they are walked for. It answers null when the commit cannot be captured. `dir`: a folder for the comparisons
 */
export async function trace({ diff, first, last, states, dir, found, items, take }) {
  const { same, unit, units, journeyOf } = eyes({ diff, first, last, states, dir, items })
  const visit = async (/** @type {number} */ at, /** @type {Item[]} */ here, /** @type {number} */ left) => {
    const only = [...new Set(here.map((i) => unit(i.screen)))]
    states[at] = await take(at, only.length >= units || only.join(' ').length > 20_000 ? null : only, left, [...new Set(here.map((i) => i.screen))].map((id) => ({ id, journey: journeyOf(id) })))
  }

  const end = states.length - 1
  if (!states[0]) {
    await visit(0, items, end - 1)
    states[0] ??= first
    // Then it was as it is now before the first of these commits: none of them changed it for good.
    for (const i of items) if ((await same(i, end, 0)) === true) found.set(i, [])
  }
  await search({ items: items.filter((i) => !found.has(i)), last: end, found, visit, same })
}

/**
 * Tells whether a screen, or a shared part on it, looks the same in two states.
 * @param {{ diff: Diff, first: Taken, last: Taken, states: (Taken | null)[], dir: string, items: Item[] }} o as for `trace`
 */
export function eyes({ diff, first, last, states, dir, items }) {
  /** Shared parts that are not a screen's own affair. @type {Map<string, Set<string>>} */
  const shared = new Map()
  for (const s of diff.shared ?? []) for (const id of s.screens) shared.set(id, (shared.get(id) ?? new Set()).add(s.key))
  // A screen that is new or gone has the new footer too, and nobody could compare it there.
  for (const s of diff.screens) {
    if (s.state !== 'new' && s.state !== 'removed') continue
    for (const p of diff.shared ?? []) if (s.id.endsWith(`--${p.device}`)) shared.set(s.id, (shared.get(s.id) ?? new Set()).add(p.key))
  }
  const known = new Map([...first.atlas.screens, ...last.atlas.screens].map((s) => [s.id, s]))
  const unit = (/** @type {string} */ id) => {
    const s = /** @type {import('./format.mjs').Screen} */ (known.get(id))
    // The device of a second person is not one the journey is run for, and a picture does not say whose it is.
    return s.journey ? `${s.journey}--` : `${s.screen}--${s.device}`
  }
  const units = new Set([...known.keys()].map(unit)).size

  // Not to be reached at the start: there, to break off is to be missing, and so it is in between.
  const unreached = new Set(diff.screens.filter((s) => s.unreached).map((s) => s.id))
  const has = (/** @type {Atlas} */ atlas, /** @type {string} */ id) => atlas.screens.find((s) => s.id === id)
  const broke = (/** @type {Atlas} */ atlas, /** @type {string} */ id) => {
    const { journey, screen, device } = /** @type {import('./format.mjs').Screen} */ (known.get(id))
    return !has(atlas, id) && atlas.failed.some((f) => f.journey === (journey ?? screen) && (journey || f.device === device))
  }
  /** Where the commits start elsewhere and the way broke off there, the earlier capture has to do. */
  const taken = (/** @type {number} */ at, /** @type {string} */ id) => (at === 0 && states[0] && !unreached.has(id) && broke(states[0].atlas, id) ? first : states[at])
  const shows = (/** @type {number} */ at, /** @type {string} */ id) => {
    const t = taken(at, id)
    return t ? has(t.atlas, id) : undefined
  }
  /** Neither there nor known to be missing: its journey broke off before. */
  const lost = (/** @type {number} */ at, /** @type {string} */ id) => {
    const atlas = taken(at, id)?.atlas
    if (!atlas) return true
    if (!unreached.has(id)) return broke(atlas, id)
    // It broke off earlier than at the start, so for another reason.
    const { journey, device } = /** @type {import('./format.mjs').Screen} */ (known.get(id))
    return !has(atlas, id) && first.atlas.screens.some((s) => s.journey === journey && s.device === device && !has(atlas, s.id))
  }
  /** @type {Map<string, ReturnType<typeof apart>>} */
  const pairs = new Map()
  let n = 0
  const pair = (/** @type {number} */ a, /** @type {number} */ b, /** @type {string} */ screen) => {
    const [x, y] = [a, b].map((at) => /** @type {Taken} */ (taken(at, screen)))
    const key = `${a} ${b} ${x === states[a]} ${y === states[b]}`
    const wanted = new Set(items.map((i) => i.screen))
    const got = pairs.get(key) ?? apart(x, y, x.atlas.screens.map((s) => s.id).filter((id) => wanted.has(id) && has(y.atlas, id)), join(dir, `pair-${n++}`))
    pairs.set(key, got)
    return got
  }

  const same = async (/** @type {Item} */ { screen, key }, /** @type {number} */ a, /** @type {number} */ b) => {
    if (lost(b, screen)) return LOST
    const [x, y] = [shows(a, screen), shows(b, screen)]
    if (!x || !y) return key ? LOST : x === y
    const { own, parts } = /** @type {{ own: boolean, parts: Set<string> }} */ ((await pair(a, b, screen)).get(screen))
    const named = [x, y].map((s) => new Set(s.parts?.map((p) => p.key)))
    const both = (/** @type {string} */ k) => named.every((keys) => keys.has(k))
    /** What the shared part is called in these two: its class may be from a later commit. */
    const called = (/** @type {string} */ o) => {
      const like = named.some((keys) => keys.has(o)) ? [] : [...named[0]].filter((k) => both(k) && kind(k) === kind(o))
      return like.length === 1 ? like[0] : o
    }
    const is = (/** @type {string} */ k, /** @type {string} */ o) => k === o || (!both(o) && !both(k) && kind(k) === kind(o))
    if (key) return ![...parts].some((k) => is(k, called(key)))
    const others = [...(shared.get(screen) ?? [])].map(called)
    return !own && [...parts].every((k) => others.some((o) => is(k, o)))
  }

  const journeyOf = (/** @type {string} */ id) => {
    const s = /** @type {import('./format.mjs').Screen} */ (known.get(id))
    return s.journey ?? s.screen
  }
  return { same, unit, units, journeyOf }
}

/** What there is to look for. One screen will do for a shared part, best one that is looked at anyway. @param {Diff} diff @returns {Item[]} */
export function itemsOf(diff) {
  const own = diff.screens.filter((s) => s.state !== 'same').map((s) => s.id)
  return [
    ...(diff.shared ?? []).map((s) => ({ screen: s.screens.find((id) => own.includes(id)) ?? s.screens[0], key: s.key })),
    ...own.map((screen) => ({ screen })),
  ]
}
