/**
 * What changed on the screens between two commits, from the captures there have been: `atlas capture --since
 * <commit> --known`. The app is not started; the screens are drawn from their frozen pages (docs/history.md).
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { launch } from './browser.mjs'
import { compare } from './compare.mjs'
import { git, gitPath, sweep, unlessStopped } from './elsewhere.mjs'
import { check } from './engine/config.mjs'
import { readAtlas, shrink } from './finish.mjs'
import { FORMAT } from './format.mjs'
import { placeOf, rangeOf, short, shower, stepsOf, write } from './history.mjs'
import { isClean, pastOf, shotOf, standOf } from './past.mjs'
import { Problem } from './problem.mjs'
import { redraw, viewOf } from './redraw.mjs'
import { serve } from './serve.mjs'
import { eyes, itemsOf, LOST } from './trace.mjs'
import { move } from './write.mjs'

/** The later state's folder is `<out>-changes`, the earlier one's has this at the end. */
const CHANGES = '-changes'
const BEFORE = '-before'
/** Drawn pages, kept for the next time in the system's temp folder. */
const DRAWN = join(tmpdir(), `atlas-pages${process.getuid ? `-${process.getuid()}` : ''}`)
const DRAWN_LIMIT = 300e6
/** Another number when `redraw` draws another way. */
const HAND = 1

/**
 * @typedef {import('./format.mjs').Atlas} Atlas
 * @typedef {import('./format.mjs').Screen} Screen
 * @typedef {import('./past.mjs').Entry & { file: string, pos: number, list: import('./past.mjs').List, lost: Set<string>, foreign: boolean, silent: (id: string) => boolean }} Known
 *   A capture and where on the line it stands. `silent`: whether it says nothing of a screen that is not in it.
 *   `lost`: what is damaged. `foreign`: files lay beside it that git did not know and that this checkout does not have
 * @typedef {{ id: string, name: string, shot: string, version: import('./past.mjs').Version }} Look  one version of a screen
 * @typedef {{ look: Look | null, pos: number, by: Known }} Last  what was seen last of a screen; null when it was not there
 */

/** Whether a commit is in the history of another. @param {string} top @param {string} sha @param {string} tip */
function holds(top, sha, tip) {
  try {
    git(top, 'merge-base', '--is-ancestor', sha, tip)
    return true
  } catch {
    return false
  }
}

/**
 * What was seen last of each screen, up to a place on the line.
 * @param {Known[]} all in their order @param {number} upTo
 */
function lastSeen(all, upTo) {
  /** @type {Map<string, { found: [string, string] | null, pos: number, by: Known }>} */
  const seen = new Map()
  /** The last one that says of every screen whether it was there. @type {Known | null} */
  let full = null
  for (const e of all) {
    if (e.pos > upTo) break
    if (e.full) full = e
    const absent = e.full ? [...seen.keys()].filter((id) => !(id in e.list)) : e.gone
    for (const id of absent) if (!e.silent(id)) seen.set(id, { found: null, pos: e.pos, by: e })
    for (const [id, found] of Object.entries(e.list)) seen.set(id, { found, pos: e.pos, by: e })
  }
  return { seen, full, last: all.findLast((e) => e.pos <= upTo) ?? null }
}

/**
 * @param {import('./engine/config.mjs').Config} config
 * @param {{ since: string, to?: string, out: string, file: string, signal?: AbortSignal, log?: (line: string) => void,
 *   report?: (diff: import('./format.mjs').Diff) => void }} o as for `history`
 */
export async function known(config, { since, to, out, file, signal, log = console.log, report = () => {} }) {
  check(config, log)
  process.env.GIT_OPTIONAL_LOCKS = '0'
  const root = dirname(file)
  const { paths } = config.history ?? {}
  const range = rangeOf(root, { since, to, paths })
  const { top, before, after } = range
  const past = pastOf(file, config.history)
  const none = (/** @type {string} */ text) => new Problem(`${text}\nTo capture both states now: npx atlas capture --since ${since}${to ? ` --to ${to}` : ''}`)
  if (!past?.entries().length) throw none('No capture of this project has been kept yet. Every capture from now on is.')

  // ---- where each capture stands ----

  if (range.note) log(`${range.note}: ${short(before.sha)} ${before.subject}`)
  const stand = to ? null : standOf(file)
  const own = placeOf(past.own, paths)
  /** @type {Map<string, Look>} */
  const looks = new Map()
  const look = (/** @type {string} */ id, /** @type {[string, string] | null} */ found) => {
    if (!found) return null
    const [name, shot] = found
    const got = looks.get(name) ?? { id, name, shot, version: /** @type {import('./past.mjs').Version} */ (past.json(name)) }
    looks.set(name, got)
    return got
  }
  /** The one each screen belongs to. @type {Map<string, string>} */
  const journeys = new Map()
  /** Files that lay beside a capture and that git did not know. @type {Map<string, string[]>} */
  const beside = new Map()
  /** The captures of one line of commits. @param {string} tip @param {boolean} open whether what is not committed yet belongs to it */
  const read = (tip, open) => {
    const line = git(top, 'log', '--first-parent', '--reverse', '--format=%H %T', tip).split('\n').map((l) => l.split(' '))
    const place = new Map(line.map(([c], i) => [c, i]))
    // After a rebase or a squash the commit is another one, and what it holds is not.
    const trees = new Map(line.map(([, t], i) => [t, i]))
    const forNow = past.settle(line.map(([c]) => c))
    const end = line.length - 1
    const posOf = (/** @type {import('./past.mjs').Entry & { file: string }} */ e) => {
      if (isClean(e, paths)) return place.get(e.commit) ?? (e.tree ? trees.get(e.tree) : undefined)
      // Of somebody's work in progress only this checkout's own counts, and only as it is now.
      if (open && stand && past.isNow(e, stand)) return end + 1
      const held = forNow.get(e.file)
      if (held) beside.set(e.file, held.loose)
      return held && place.get(held.commit)
    }
    const all = past.entries().flatMap((e) => {
      const pos = posOf(e)
      if (pos === undefined || !past.read(e.screens) || !past.read(e.about)) return []
      const list = /** @type {import('./past.mjs').List} */ (past.json(e.screens))
      // One that is damaged was there, and that is all there is to say.
      const lost = new Set(Object.keys(list).filter((id) => !past.whole(list[id][0], false)))
      for (const id of lost) delete list[id]
      for (const [id, found] of Object.entries(list)) if (!journeys.has(id)) journeys.set(id, look(id, found)?.version.screen.journey ?? id.slice(0, id.lastIndexOf('--')))
      // Where a journey broke off, nobody knows of its later screens.
      const broke = new Set(e.failed.map((f) => f.journey))
      const foreign = open && pos <= end && (beside.get(e.file) ?? []).some((p) => !stand?.dirty || stand.dirty === 'many' || !e.dirty || e.dirty === 'many' || stand.dirty[p] !== e.dirty[p])
      return [/** @type {Known} */ ({ ...e, pos, list, lost, foreign, silent: (id) => lost.has(id) || broke.has(journeys.get(id) ?? '') })]
    })
    // A file that lay there before as well is not what is new, so such a capture shows the last commit.
    for (const e of all) {
      const held = e.pos > end ? forNow.get(e.file) : undefined
      const prior = held && place.get(held.commit) === end && all.filter((x) => x.pos < end).sort((a, b) => a.pos - b.pos || a.at.localeCompare(b.at)).at(-1)
      if (!held || !prior || !held.loose.every((p) => prior.dirty && prior.dirty !== 'many' && e.dirty && e.dirty !== 'many' && prior.dirty[p] === e.dirty[p])) continue
      e.pos = end
      beside.set(e.file, held.loose)
    }
    // Of one commit, a capture with nothing beside it says more.
    all.sort((a, b) => a.pos - b.pos || Number(beside.has(b.file)) - Number(beside.has(a.file)) || a.at.localeCompare(b.at))
    // What lay beside it and is not in this checkout only counts where nothing better shows the commit.
    return { line, place, end, all: all.filter((e) => !e.foreign || !all.some((x) => x.full && !x.foreign && x.pos === e.pos)) }
  }
  const main = read(after.sha, !to)
  const { line, place, end, all } = main
  const tail = end + 1

  /** @type {string[]} */
  const notes = []
  const commits = (/** @type {number} */ n) => `${n} ${n === 1 ? 'commit' : 'commits'}`
  /** How many commits after a place on a line may have changed a screen. @param {string[][]} on @param {number} pos @param {string} until */
  const stepsAfter = (on, pos, until) => (pos >= on.length ? 0 : stepsOf(top, on[pos][0], until, own).length)
  const nameIn = (/** @type {string[][]} */ on, /** @type {number} */ pos) => short(on[Math.min(pos, on.length - 1)][0])
  const nameOf = (/** @type {number} */ pos) => nameIn(line, pos)

  // Where a branch took its base in, the earlier state is the base's, and that lies on another line.
  const other = place.has(before.sha) ? null : read(before.sha, false)
  const early = other?.all.length ? other : main
  const split = early !== main
  /** Where the later side begins. */
  const asked = place.get(before.sha) ?? place.get(range.start ?? '') ?? 0
  let from = split ? early.end : asked
  if (!early.all.some((e) => e.pos <= from)) {
    const next = all.find((e) => e.full) ?? all[0]
    if (!next) throw none(`None of the captures that were kept is of a commit on this line.`)
    const later = next.pos - from
    from = next.pos
    notes.push(`There is no capture of ${short(before.sha)} or of anything before it. The comparison starts at ${nameOf(from)}, ${commits(later)} later`)
  }
  const [was, now] = [lastSeen(early.all, from), lastSeen(all, to ? end : tail)]
  /** The branch where the two parted, and the commit that took the base in. */
  const start = lastSeen(all, asked)
  let merge = asked + 1
  if (split)
    for (let high = end; merge < high; ) {
      const mid = (merge + high) >> 1
      if (holds(top, before.sha, line[mid][0])) high = mid
      else merge = mid + 1
    }
  if (!was.last || !now.last || was.last.file === now.last.file || (split && now.last.pos <= asked)) throw none(`There is ${was.last ? `one capture, of ${nameIn(early.line, was.last.pos)}, and none` : 'no capture'} since.`)
  if (was.last.pos < (split ? early.end : asked)) {
    const missed = stepsAfter(early.line, was.last.pos, before.sha)
    if (missed) notes.push(`${short(before.sha)} was not captured. The earlier pictures are from ${nameIn(early.line, was.last.pos)}, ${commits(missed)} before it`)
  }
  if (now.last.pos < end) {
    const missed = stepsAfter(line, now.last.pos, after.sha)
    if (missed) notes.push(`Nobody captured ${missed === 1 ? 'the last commit' : `the last ${missed} commits`}: the later pictures are from ${nameOf(now.last.pos)}`)
  }
  if (stand && past.work(stand).length && !past.isNow(now.last, stand)) notes.push('What is not committed yet has not been captured as it is now')
  if (other && !split) notes.push(`Nothing of the line of ${short(before.sha)} was captured, so what came from there is among the changes`)
  /** Whether a screen may have changed on the base after it was captured there. */
  const vague = (/** @type {string} */ id) => stepsAfter(early.line, was.seen.get(id)?.pos ?? was.full?.pos ?? /** @type {Known} */ (was.last).pos, before.sha) > 0
  /** A screen's picture, null when it was not there, undefined when nobody knows. @param {typeof was} side @param {string} id */
  const shot = (side, id) => (side.seen.has(id) ? (side.seen.get(id)?.found?.[1] ?? null) : side.full && !side.full.silent(id) ? null : undefined)
  // What the branch showed before it took its base in is only how it looks now where the base left the screen alone.
  if (split)
    for (const id of new Set([...now.seen.keys(), ...was.seen.keys()])) {
      const [s, w] = [now.seen.get(id), was.seen.get(id)]
      if (s && (s.pos >= merge || (s.pos > asked && shot(start, id) !== undefined && shot(start, id) === shot(was, id) && (!vague(id) || (s.found?.[1] ?? null) !== shot(start, id))))) continue
      const gone = !s && all.some((e) => e.full && e.pos >= merge && !(id in e.list) && !e.silent(id))
      if (w && !gone) now.seen.set(id, w)
      else now.seen.delete(id)
    }

  // ---- the two states ----

  /** @param {typeof was} state */
  const shown = (state) => new Map([...state.seen].map(([id, s]) => [id, /** @type {Last} */ ({ look: look(id, s.found), pos: s.pos, by: s.by })]))
  const [had, has] = [shown(was), shown(now)]
  // Of these nobody knows how they were: a capture of a few screens says nothing about the others.
  const unknown = [...has].filter(([id, s]) => s.look && !had.has(id) && (!was.full || was.full.lost.has(id)))
  /** Whether a screen may have changed after it was seen last, and nobody looked. */
  const missed = new Map()
  const unseen = (/** @type {Last} */ s) => {
    if (split && s.by.pos === s.pos && early.all.includes(s.by)) return true
    if (!missed.has(s.pos)) missed.set(s.pos, s.pos < /** @type {Known} */ (now.last).pos && (stepsAfter(line, s.pos, after.sha) > 0 || now.last?.pos === tail))
    return missed.get(s.pos)
  }
  const left = [...has].filter(([, s]) => s.look && unseen(s))
  /** Seen only once in all that time, so there is nothing to compare. */
  const once = new Set([...has].filter(([id, s]) => s.look && had.get(id)?.by === s.by && (unseen(s) || stepsAfter(split ? early.line : line, s.pos, after.sha) > 0)).map(([id]) => id))
  const some = (/** @type {string[]} */ ids) => `${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ` and ${ids.length - 5} more` : ''}`
  if (left.length) notes.push(`${left.length} of ${[...has.values()].filter((s) => s.look).length} screens were not in the last captures, so what changed on them since is missing: ${some(left.map(([id]) => id))}`)

  // Captures that were not made alike differ for reasons of their own.
  const begins = split ? (start.last?.pos ?? asked) : was.last.pos
  const needed = new Set([...had.values(), ...has.values()].map((s) => s.by))
  // Of one commit the last whole capture counts; what it replaced only where a picture is still from it.
  const counts = (/** @type {Known} */ e, /** @type {number} */ i) => e.pos >= begins && (needed.has(e) || !all.slice(i + 1).some((x) => x.full && x.pos === e.pos))
  const used = [...new Set([...[...had.values()].map((s) => s.by).sort((a, b) => a.pos - b.pos), ...all.filter(counts)])]
  const between = (/** @type {(e: Known) => unknown} */ of) => {
    const i = used.findIndex((e, k) => k > 0 && of(e) !== of(used[k - 1]))
    if (i < 0) return null
    const [a, b] = [used[i - 1], used[i]].map((e) => short(e.commit))
    return a === b ? `between two captures of ${a}` : `between the captures of ${a} and ${b}`
  }
  const [key, given] = [between((e) => e.key), between((e) => e.given ?? '')]
  if (key) notes.push(`The config or the engine changed ${key}, so some of the differences may come from that`)
  if (given) notes.push(`A file of history.copy changed ${given}, so some of the differences may come from that`)
  const strays = [...new Set(used.flatMap((e) => beside.get(e.file) ?? []))].filter((p) => new Set(used.map((e) => (e.dirty && e.dirty !== 'many' ? e.dirty[p] : undefined))).size > 1)
  if (strays.length) notes.push(`Git did not know ${some(strays)} when it was captured. If the app uses ${strays.length === 1 ? 'it' : 'them'}, some of the differences may come from that and not from a commit`)
  for (const n of notes) log(`${n}.`)

  const name = basename(out)
  await sweep(dirname(out), new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?:new|old)${CHANGES}(?:${BEFORE})?-(\\d+)$`))
  const [later, earlier] = [`${out}${CHANGES}`, `${out}${CHANGES}${BEFORE}`]
  const fresh = [`${out}.new${CHANGES}-${process.pid}`, `${out}.new${CHANGES}${BEFORE}-${process.pid}`]
  await sweep(tmpdir(), /^atlas-(?:drawn|known)-(\d+)-/)
  const temp = mkdtempSync(join(tmpdir(), `atlas-known-${process.pid}-`))
  try {
    const failed = (/** @type {typeof was} */ state) => (state.full?.failed ?? []).map((f) => ({ ...f, error: '' }))
    const atlases = [
      build(past, [...new Set([...early.all, ...all])], was, had, { commit: nameIn(early.line, was.last.pos), branch: from === was.last.pos ? range.name : was.last.branch, failed: [...failed(was), ...unknown.map(([, s]) => ({ journey: journeys.get(/** @type {Look} */ (s.look).id) ?? '', device: /** @type {Look} */ (s.look).version.screen.device, error: 'Not captured' }))] }),
      build(past, [...new Set([...early.all, ...all])], now, has, { commit: nameOf(now.last.pos), branch: to ? (now.last.branch ?? to) : git(top, 'branch', '--show-current') || null, failed: failed(now) }),
    ]

    // ---- their pictures ----

    const draw = drawer(past, { temp, signal })
    /** Both sides drawn, or both from the small pictures: one of each would differ in itself. */
    const small = (/** @type {string} */ id) => [...early.all, ...all].every((e) => !e.list[id] || !!look(id, e.list[id])?.version.pic)
    const shots = shotsIn(out)
    /** Where nothing changed, the browser's own picture will do, if it is still there. */
    const real = (/** @type {Look} */ l) => (had.get(l.id)?.look && had.get(l.id)?.look?.shot !== has.get(l.id)?.look?.shot ? null : shots(l.id, l.shot))
    const wanted = [...had.values(), ...has.values()].flatMap((s) => (s.look ? [s.look] : []))
    const todo = wanted.filter((l) => !real(l))
    log(`${wanted.length ? new Set([...had.keys(), ...has.keys()]).size : 0} screens, from ${used.length} ${used.length === 1 ? 'capture' : 'captures'}. Drawing those that changed …`)
    await draw(todo.map((l) => ({ look: l, small: small(l.id) })))
    for (const [i, side] of [has, had].entries()) {
      const dir = fresh[i]
      const atlas = atlases[1 - i]
      for (const s of side.values()) if (s.look) lay(past, dir, s.look, real(s.look) ?? draw.of(s.look, small(s.look.id)))
      for (const s of atlas.screens) s.shot = `screens/${s.id}/shot${extname(real(/** @type {Look} */ (side.get(s.id)?.look)) ?? draw.of(/** @type {Look} */ (side.get(s.id)?.look), small(s.id)))}`
      writeFileSync(join(dir, 'atlas.json'), JSON.stringify(atlas, null, 1))
      readAtlas(dir)
    }
    unlessStopped(signal)

    // ---- what differs, and since when ----

    const diff = await compare(fresh[1], fresh[0], { sameConfig: !unknown.length && !!was.full?.key && !key })
    if (once.size) {
      const same = diff.screens.filter((s) => s.state === 'same' && once.has(s.id)).map((s) => s.id)
      diff.screens = diff.screens.filter((s) => !same.includes(s.id))
      if (same.length) diff.unknown = [...(diff.unknown ?? []), ...same]
    }
    if (notes.length) diff.notes = notes
    const items = itemsOf(diff)
    /** Where a screen was seen last before, or was last known not to be there. */
    const startOf = (/** @type {string} */ id) => (split ? asked : (had.get(id)?.pos ?? all.findLast((e) => e.full && e.pos <= from && !(id in e.list) && !e.silent(id))?.pos ?? was.full?.pos ?? from))
    /** That may be older than the commit that was asked for. */
    const oldest = Math.min(split ? asked : from, ...items.map((i) => startOf(i.screen)))
    const steps = stepsOf(top, split ? before.sha : line[oldest][0], after.sha, own)
    const rank = new Map(steps.map((s, i) => [place.get(s.full) ?? 0, i + 1]))
    const stateOf = (/** @type {number} */ pos) => (pos === tail ? steps.length + 1 : Math.max(0, ...[...rank].filter(([at]) => at <= pos).map(([, k]) => k)))
    const screens = new Set(items.map((i) => i.screen))
    /** One for each commit that somebody captured, with the screens in question. @type {(import('./trace.mjs').Taken | null)[]} */
    const states = Array.from({ length: steps.length + 3 }, () => null)
    /** Where the branch and its base parted is a state of its own, and so is what the base showed when it was taken in: 0. */
    const parted = steps.length + 2
    const joined = rank.get(merge) ?? 0
    /** @type {Set<string>} */
    const atStart = new Set()
    /** @type {Map<string, Set<number>>} */
    const points = new Map([...screens].map((id) => [id, new Set()]))
    /** @type {{ look: Look, dir: string }[]} */
    const places = []
    if (split) {
      states[0] = { dir: join(temp, 'state-0'), atlas: { ...atlases[0], screens: [], edges: [], stories: [], findings: [], failed: [] } }
      for (const id of screens) {
        const l = had.get(id)?.look
        if (!had.has(id) && !was.full) continue
        points.get(id)?.add(0)
        if (!l) continue
        places.push({ look: l, dir: states[0].dir })
        states[0].atlas.screens.push(screenOf(l, ''))
      }
      /** @type {import('./trace.mjs').Taken} */
      const state = { dir: join(temp, `state-${parted}`), atlas: { ...states[0].atlas, screens: [] } }
      states[parted] = state
      for (const id of screens) {
        if (shot(start, id) === undefined) continue
        atStart.add(id)
        const l = look(id, start.seen.get(id)?.found ?? null)
        if (!l) continue
        places.push({ look: l, dir: state.dir })
        state.atlas.screens.push(screenOf(l, ''))
      }
    }
    for (const e of all) {
      if (e.pos < oldest || (split && e.pos <= asked) || e.pos > (to ? end : tail)) continue
      const k = stateOf(e.pos)
      const dir = join(temp, `state-${k}`)
      const state = (states[k] ??= { dir, atlas: { ...atlases[1], screens: [], edges: [], stories: [], findings: [], failed: [] } })
      for (const id of screens) {
        const l = look(id, e.list[id] ?? null)
        // Made with another config than both states: it may have had the screen under another id.
        const [then, since] = [had.get(id), has.get(id)]
        if (!l && then?.look && since?.look && e.key !== then.by.key && e.key !== since.by.key) continue
        if (e.pos < startOf(id) || (!l && (e.silent(id) || !(e.full || e.gone.includes(id))))) continue
        points.get(id)?.add(k)
        state.atlas.screens = state.atlas.screens.filter((s) => s.id !== id)
        if (!l) continue
        places.push({ look: l, dir })
        state.atlas.screens.push(screenOf(l, ''))
      }
    }
    await draw(places.map((p) => ({ look: p.look, small: small(p.look.id) })))
    for (const { look: l, dir } of places) {
      const file = draw.of(l, small(l.id))
      const s = states[Number(dir.slice(dir.lastIndexOf('-') + 1))]?.atlas.screens.find((x) => x.id === l.id)
      if (s) s.shot = `screens/${l.id}/shot${extname(file)}`
      picture(dir, l.id, file)
    }
    const [first, last] = [{ dir: fresh[1], atlas: atlases[0] }, { dir: fresh[0], atlas: atlases[1] }]
    const { same } = eyes({ diff, first, last, states, dir: join(temp, 'pairs'), items })
    /** @type {Map<import('./trace.mjs').Item, import('./trace.mjs').Stretch[]>} */
    const found = new Map()
    /** The changes from one of these states to the next. @param {import('./trace.mjs').Item} item @param {number[]} its */
    const along = async (item, its) => {
      /** @type {import('./trace.mjs').Stretch[]} */
      const changes = []
      let at = its[0]
      for (const k of its.slice(1)) {
        const alike = await same(item, at, k)
        if (alike === LOST) continue
        if (!alike) changes.push({ from: at, to: k })
        at = k
      }
      return changes
    }
    /**
     * Until the branch took its base in, its captures lack what the base did meanwhile, so they are held against where the
     * two parted. From then on they are held against the base. Null when nobody can tell.
     * @param {import('./trace.mjs').Item} item @param {number[]} its
     */
    const across = async (item, its) => {
      const [own, then] = [its.filter((k) => k && k < joined), its.filter((k) => k && k >= joined)]
      const unsure = vague(item.screen)
      const known = atStart.has(item.screen)
      const changes = (await along(item, known ? [parted, ...own] : own)).map((c) => (c.from === parted ? { ...c, from: 0, look: parted } : c))
      if (!known && own.length) changes.unshift({ from: 0, to: own[0] })
      const first = then[0]
      if (first === undefined) return changes.length ? changes : null
      const alike = unsure || !its.includes(0) ? LOST : await same(item, 0, first)
      const rest = await along(item, then)
      // What the base showed is not known, so neither is what the merge itself brought.
      if (alike === LOST) return changes.length && known ? [...changes, ...rest] : rest.length ? rest : null
      if (alike) return rest.length ? rest : [{ from: 0, to: /** @type {number} */ (then.at(-1)) }]
      const last = own.at(-1)
      if (last === undefined || !known) return [{ from: 0, to: first }, ...rest]
      if (!changes.length) return [{ from: last, to: first, look: 0 }, ...rest]
      // Both changed it: what of it came when cannot be told apart.
      if ((await same(item, parted, 0)) !== true) return [{ from: changes[0].from, to: first, look: 0 }, ...rest]
      return [...changes, ...(await along(item, [last, first])), ...rest]
    }
    for (const item of items) {
      unlessStopped(signal)
      const its = [...(points.get(item.screen) ?? [])].sort((a, b) => a - b)
      if (split) {
        const changes = await across(item, its)
        if (changes) found.set(item, changes)
        continue
      }
      const changes = await along(item, its)
      // Several too small to count, that only count together.
      if (!changes.length && its.length > 1) changes.push({ from: its[0], to: /** @type {number} */ (its.at(-1)) })
      // Its journey broke off at the start: it came with one of the commits since.
      if (its.length === 1 && !had.has(item.screen) && stateOf(startOf(item.screen)) < its[0]) changes.push({ from: stateOf(startOf(item.screen)), to: its[0] })
      if (changes.length) found.set(item, changes)
    }
    const result = { diff, earlier, later, open: /** @type {string[]} */ ([]), uncommitted: /** @type {string[]} */ ([]), perhaps: /** @type {{ id: string, commits: string[] }[]} */ ([]), failed: [], notes }
    write({ top, steps, items, found, later: fresh[0], dirty: !to, show: shower(states, steps, last) }, result)
    unlessStopped(signal)
    for (const [i, dir] of [later, earlier].entries()) {
      const old = `${out}.old${dir.slice(out.length)}-${process.pid}`
      if (existsSync(dir)) move(dir, old)
      move(fresh[i], dir)
      rmSync(old, { recursive: true, force: true, maxRetries: 5 })
    }
    report(diff)
    if (gitIgnores(top, later) === false) log(`! git does not ignore ${later}. Put ${gitPath(top, realpathSync.native(root))}/${name}*/ into .gitignore`)
    return result
  } finally {
    for (const d of [...fresh, temp]) rmSync(d, { recursive: true, force: true, maxRetries: 5 })
  }
}

/** @param {string} top @param {string} path */
function gitIgnores(top, path) {
  try {
    git(top, 'check-ignore', '--quiet', path)
    return true
  } catch {
    return false
  }
}

/** The pictures of a capture that is still there, if they are the ones a version was made from. @param {string} out */
function shotsIn(out) {
  /** @type {Map<string, string>} */
  const hashes = new Map()
  let files = new Map()
  try {
    files = new Map(readAtlas(out).screens.map((s) => [s.id, join(out, s.shot)]))
  } catch {
    // None there.
  }
  return (/** @type {string} */ id, /** @type {string} */ shot) => {
    const file = files.get(id)
    if (!file || !existsSync(file)) return null
    if (!hashes.has(file)) hashes.set(file, shotOf(file))
    return hashes.get(file) === shot ? file : null
  }
}

/** @param {Look} l @param {string} ext of its picture @returns {Screen} */
const screenOf = ({ id, version }, ext) => /** @type {Screen} */ ({ ...version.screen, shot: `screens/${id}/shot${ext}`, thumb: `screens/${id}/thumb.webp`, page: `screens/${id}/page.html`, spots: `screens/${id}/spots.json` })

/**
 * The atlas of a state, put together from the captures that saw its screens last.
 * @param {import('./past.mjs').Past} past @param {Known[]} all @param {ReturnType<typeof lastSeen>} state @param {Map<string, Last>} seen
 * @param {{ commit: string, branch: string | null, failed: Atlas['failed'] }} o @returns {Atlas}
 */
function build(past, all, state, seen, { commit, branch, failed }) {
  const last = /** @type {Known} */ (state.last)
  const about = /** @type {import('./past.mjs').About} */ (past.json(last.about))
  const { areas, devices, actors } = { areas: [...about.areas], devices: { ...about.devices }, actors: { ...about.actors } }
  const screens = [...seen.values()].flatMap((s) => (s.look ? [{ s, screen: screenOf(s.look, '') }] : []))
  for (const { s, screen } of screens) {
    if (areas.some((a) => a.id === screen.area) && devices[screen.device] && (!screen.actor || actors[screen.actor])) continue
    // The config has dropped what this screen still names.
    const then = /** @type {import('./past.mjs').About} */ (past.json(s.by.about))
    const area = then.areas.find((a) => a.id === screen.area)
    if (area && !areas.some((a) => a.id === area.id)) areas.push(area)
    devices[screen.device] ??= then.devices[screen.device]
    if (screen.actor) actors[screen.actor] ??= then.actors[screen.actor]
  }
  const has = new Set(screens.map((s) => s.screen.id))
  const order = new Map(all.flatMap((e) => Object.keys(e.list)).map((id, i) => [id, i]))
  return {
    format: FORMAT, ...about, areas, devices, actors, capturedAt: last.at, commit, branch, failed,
    screens: screens.map((s) => s.screen).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
    edges: about.edges.filter((e) => has.has(e.from) && has.has(e.to)),
    stories: about.stories.map((s) => ({ ...s, steps: s.steps.filter((id) => has.has(id)) })).filter((s) => s.steps.length),
    findings: about.findings.map((f) => ({ ...f, screens: f.screens.filter((id) => has.has(id)) })).filter((f) => f.screens.length),
  }
}

/** @param {string} dir @param {string} id @param {string} file its thumb lies beside it, or in the atlas it is from */
function picture(dir, id, file) {
  const to = join(dir, 'screens', id)
  mkdirSync(to, { recursive: true })
  copyFileSync(file, join(to, `shot${extname(file)}`))
  copyFileSync(basename(file).startsWith('shot.') ? join(dirname(file), 'thumb.webp') : file.replace(/\.\w+$/, '.thumb.webp'), join(to, 'thumb.webp'))
}

/** Everything a screen has in an atlas. @param {import('./past.mjs').Past} past @param {string} dir @param {Look} l @param {string} file */
function lay(past, dir, l, file) {
  picture(dir, l.id, file)
  page(past, dir, l.version, join('screens', l.id))
  writeFileSync(join(dir, 'screens', l.id, 'spots.json'), past.get(l.version.spots))
}

/** @param {import('./past.mjs').Past} past @param {string} dir @param {import('./past.mjs').Version} v @param {string} at */
function page(past, dir, v, at) {
  mkdirSync(join(dir, at), { recursive: true })
  mkdirSync(join(dir, 'assets'), { recursive: true })
  for (const [name, object] of Object.entries(v.assets)) if (!existsSync(join(dir, 'assets', name))) writeFileSync(join(dir, 'assets', name), past.get(object))
  writeFileSync(join(dir, at, 'page.html'), past.page(v.page))
}

/**
 * Draws versions, each once, and knows the file of each afterwards.
 * @param {import('./past.mjs').Past} past @param {{ temp: string, signal?: AbortSignal }} o
 */
function drawer(past, { temp, signal }) {
  let engine = ''
  const keyOf = (/** @type {Look} */ { version: v }, /** @type {boolean} */ small) => createHash('sha256')
    .update(JSON.stringify(small ? ['pic', v.pic] : [HAND, engine, v.page, Object.values(v.assets).sort(), viewOf(/** @type {Screen} */ (v.screen), { touch: v.touch }), v.scale])).digest('hex').slice(0, 24)
  /** @type {Map<string, string>} */
  const files = new Map()
  const draw = async (/** @type {{ look: Look, small: boolean }[]} */ wanted) => {
    const browser = await launch()
    engine = browser.version()
    const work = join(temp, 'work')
    mkdirSync(work, { recursive: true })
    mkdirSync(DRAWN, { recursive: true, mode: 0o700 })
    const served = await serve({ '/work/': work })
    const halt = () => void browser.close().catch(() => {})
    signal?.addEventListener('abort', halt)
    try {
      /** @type {Map<string, { look: Look, small: boolean }>} */
      const jobs = new Map()
      for (const w of wanted) {
        const key = keyOf(w.look, w.small)
        const there = ['webp', 'png'].map((x) => join(DRAWN, `${key}.${x}`)).find((f) => existsSync(f) && existsSync(f.replace(/\.\w+$/, '.thumb.webp')))
        if (!there) jobs.set(key, w)
        else {
          for (const f of [there, there.replace(/\.\w+$/, '.thumb.webp')]) utimesSync(f, new Date(), new Date())
          files.set(key, there)
        }
      }
      if (!jobs.size) return
      const look = await browser.newPage()
      await look.goto(`${served.url}/none`).catch(() => {})
      const keep = async (/** @type {string} */ key, /** @type {string} */ from, /** @type {Look} */ l) => {
        const { thumb, whole } = await look.evaluate(shrink, { src: `/work/${from}`, width: Math.min(720, l.version.screen.size.w), whole: true })
        const to = join(DRAWN, `${key}.${whole ? 'webp' : 'png'}`)
        for (const [file, data] of /** @type {[string, Buffer][]} */ ([[to.replace(/\.\w+$/, '.thumb.webp'), Buffer.from(thumb, 'base64')], [to, whole ? Buffer.from(whole, 'base64') : readFileSync(join(work, from))]])) {
          writeFileSync(`${file}.${process.pid}`, data)
          move(`${file}.${process.pid}`, file)
        }
        files.set(key, to)
        rmSync(join(work, from), { force: true })
      }
      /** @type {(import('./redraw.mjs').Job & { key: string, l: Look })[]} */
      const pages = []
      for (const [key, w] of jobs) {
        const { version: v } = w.look
        if (w.small && v.pic) {
          writeFileSync(join(work, `${key}.webp`), past.get(v.pic))
          await keep(key, `${key}.webp`, w.look)
          continue
        }
        page(past, work, v, join('screens', key))
        pages.push({ key, l: w.look, url: `${served.url}/work/screens/${key}/page.html`, view: viewOf(/** @type {Screen} */ (v.screen), { touch: v.touch }), scale: v.scale, file: join(work, `${key}.png`) })
      }
      await redraw(browser, pages, (job) => {
        const { key, l } = /** @type {typeof pages[0]} */ (job)
        return keep(key, `${key}.png`, l)
      })
    } catch (e) {
      unlessStopped(signal)
      throw e
    } finally {
      signal?.removeEventListener('abort', halt)
      await browser.close().catch(() => {})
      await served.close()
      tidy()
    }
  }
  draw.of = (/** @type {Look} */ l, /** @type {boolean} */ small) => /** @type {string} */ (files.get(keyOf(l, small)))
  return draw
}

/** The drawn pages nobody asked for in the longest time go first. */
function tidy() {
  const all = readdirSync(DRAWN).flatMap((f) => {
    const s = statSync(join(DRAWN, f), { throwIfNoEntry: false })
    return s ? [{ file: join(DRAWN, f), size: s.size, at: s.mtimeMs }] : []
  }).sort((a, b) => b.at - a.at)
  let sum = 0
  for (const f of all) if ((sum += f.size) > DRAWN_LIMIT && f.at < Date.now() - 3_600_000) rmSync(f.file, { force: true })
}
