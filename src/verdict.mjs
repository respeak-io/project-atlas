/** What two captures say about each screen, apart from the pictures. For the command line and the viewer. */
import { NOISE } from './differ.mjs'
import { DIFF_FORMAT } from './format.mjs'

/**
 * @typedef {import('./format.mjs').Atlas} Atlas
 * @typedef {import('./format.mjs').Screen} Screen
 * @typedef {import('./format.mjs').Diff} Diff
 * @typedef {{ share: number, ignored: number, parts?: import('./differ.mjs').PartFound[] }} Found
 *   One pair of pictures, compared, in percent. With `parts`, `share` is about the rest of the picture
 */

/** @param {Atlas} x @returns {import('./format.mjs').Stamp} */
const stamp = (x) => ({ capturedAt: x.capturedAt, commit: x.commit, branch: x.branch })

/** Whether both are the same capture. @param {any} a @param {any} b */
export const isSame = (a, b) => ['capturedAt', 'commit', 'branch'].every((k) => a?.[k] === b?.[k])

/** Whether this is a comparison of these two captures, and not of earlier ones or something else. @param {any} diff @param {Atlas} before @param {Atlas} after @returns {diff is Diff} */
export const isAbout = (diff, before, after) => diff?.format === DIFF_FORMAT && isSame(diff.before, before) && isSame(diff.after, after) &&
  every(diff.screens, (s) => text(s?.id) && every(s.parts ?? [], text) && causes(s.by)) && every(diff.unknown ?? [], text) &&
  every(diff.shared ?? [], (p) => [p?.key, p?.name, p?.device].every(text) && every(p.screens, text) && Number.isFinite(p.changed) && causes(p.by)) &&
  every(diff.commits ?? [], (c) => [c?.sha, c?.subject].every(text))
const text = (/** @type {unknown} */ x) => typeof x === 'string'
const every = (/** @type {unknown} */ x, /** @type {(one: any) => boolean} */ ok) => Array.isArray(x) && x.every(ok)
const causes = (/** @type {unknown} */ by) => every(by ?? [], (c) => every(c?.commits, text))

/** The share of the whole picture that differs, with all its parts, or those that `counts` leaves. @param {Found} f @param {(p: import('./differ.mjs').PartFound) => boolean} [counts] */
export const total = (f, counts = () => true) => Math.round((f.parts ?? []).filter(counts).reduce((sum, p) => sum + p.whole, f.share) * 100) / 100

/** Whether a screen may be missing, or be an older picture, because its journey broke off. @param {Atlas} atlas @param {readonly Screen[]} all */
function doubts(atlas, all) {
  const unit = (/** @type {string} */ journey, /** @type {string} */ device) => `${journey} ${device}`
  const by = (/** @type {Screen} */ s) => s.journey ?? s.screen
  const broke = new Set(atlas.failed.map((f) => unit(f.journey, f.device)))
  const names = new Set(atlas.failed.map((f) => f.journey))
  // A second person's pictures have a device the journey never starts on.
  const starts = new Set(all.filter((s) => s.n === 0).map((s) => unit(by(s), s.device)))
  return (/** @type {Screen} */ s) => {
    const u = unit(by(s), s.device)
    return broke.has(u) || (names.has(by(s)) && !starts.has(u))
  }
}

/**
 * @param {Atlas} before @param {Atlas} after
 * @param {{ sameConfig?: boolean }} [o] both were captured with the config of the later one. A journey that only breaks
 *   off in the earlier state then says that its screens were not there yet, or not to be reached that way
 */
export function judge(before, after, { sameConfig = false } = {}) {
  const was = new Map(before.screens.map((s) => [s.id, s]))
  const now = new Set(after.screens.map((s) => s.id))
  const is = new Map(after.screens.map((s) => [s.id, s]))
  const all = [...before.screens, ...after.screens]
  const [lostThen, lostNow] = [doubts(before, all), doubts(after, all)]
  const gone = before.screens.filter((s) => !now.has(s.id))
  const differs = (/** @type {{ share: number }} */ p) => p.share > NOISE

  /**
   * The parts that differ on several screens of a device and on half of those that have them: one change, and not one
   * of each screen. `beyond`: the screens where it differs far more than usual, so by something of their own as well.
   * By device and key.
   * @param {ReadonlyMap<string, Found>} found
   */
  const common = (found) => {
    /** @type {Map<string, { key: string, name: string, device: string, have: number, all: { id: string, share: number, size: number }[] }>} */
    const parts = new Map()
    for (const s of after.screens)
      for (const p of (was.has(s.id) && found.get(s.id)?.parts) || []) {
        // Perhaps it is still the earlier picture.
        if (!total(/** @type {Found} */ (found.get(s.id))) && lostNow(s)) continue
        const key = `${s.device} ${p.key}`
        const one = parts.get(key) ?? { key: p.key, name: p.name, device: s.device, have: 0, all: [] }
        parts.set(key, one)
        one.have++
        // Of a menu as tall as the page the share says little, so its pixels count as well.
        if (differs(p)) one.all.push({ id: s.id, share: p.share, size: p.whole * Math.max(was.get(s.id)?.size?.h ?? 1, s.size?.h ?? 1) })
      }
    const middle = (/** @type {number[]} */ all) => all.sort((a, b) => a - b)[(all.length - 1) >> 1]
    return new Map([...parts].filter(([, p]) => p.all.length > 1 && p.all.length * 2 >= p.have).flatMap(([id, { all, have, ...p }]) => {
      const [share, size] = [middle(all.map((o) => o.share)), middle(all.map((o) => o.size))]
      const far = (/** @type {typeof all[0]} */ o) => o.share > 2 * share && o.share > share + NOISE && o.size > 2 * size
      // Where it can be seen as a whole comes first: that is the screen it is shown on.
      const hidden = (/** @type {{ id: string }} */ o) => [was, is].some((x) => x.get(o.id)?.parts?.some((q) => q.key === p.key && q.over))
      const usual = all.filter((o) => !far(o)).sort((a, b) => Number(hidden(a)) - Number(hidden(b)))
      return usual.length > 1 ? [[id, { ...p, screens: usual.map((o) => o.id), changed: Math.max(...usual.map((o) => o.share)), beyond: all.filter(far).map((o) => o.id) }]] : []
    }))
  }
  return {
    /** What there is to compare, earlier and later. */
    pairs: after.screens.flatMap((s) => {
      const then = was.get(s.id)
      return then ? [/** @type {[Screen, Screen]} */ ([then, s])] : []
    }),

    /** The answer as far as `found` goes; a pair that is not in it is left out. @param {ReadonlyMap<string, Found>} found @returns {Diff} */
    diff(found) {
      /** @type {string[]} */
      const unknown = []
      /** @type {Diff['screens']} */
      const screens = []
      const say = (/** @type {boolean} */ lost, /** @type {Diff['screens'][0]} */ s) => (lost ? unknown.push(s.id) : screens.push(s))
      const many = common(found)
      for (const s of after.screens) {
        const f = found.get(s.id)
        const isShared = (/** @type {{ key: string }} */ p) => many.get(`${s.device} ${p.key}`)?.beyond.includes(s.id) === false
        if (!was.has(s.id)) say(lostThen(s) && (!sameConfig || lostNow(s)), { id: s.id, state: 'new', changed: 100, ...(lostThen(s) ? { unreached: true } : {}) })
        else if (f) {
          const parts = (f.parts ?? []).filter((p) => isShared(p) && differs(p)).map((p) => p.key)
          const changed = total(f, (p) => !isShared(p))
          say(changed <= NOISE && !parts.length && lostNow(s), {
            id: s.id, state: changed > NOISE ? 'changed' : 'same', changed, ...(f.ignored ? { ignored: f.ignored } : {}), ...(parts.length ? { parts } : {}),
          })
        }
      }
      for (const s of gone) say(lostNow(s), { id: s.id, state: 'removed', changed: 100 })
      const shared = [...many.values()].map(({ beyond, ...p }) => p)
      return { format: DIFF_FORMAT, before: stamp(before), after: stamp(after), screens, ...(unknown.length ? { unknown } : {}), ...(shared.length ? { shared } : {}) }
    },
  }
}
