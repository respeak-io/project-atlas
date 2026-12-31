/** What a stretch of commits did to the screens, see docs/history.md: `atlas capture --since <commit>`. */
import { copyFileSync, existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path'
import { compare, STEPS } from './compare.mjs'
import { Elsewhere, git, gitPath, shoot, sweep, unlessStopped } from './elsewhere.mjs'
import { check } from './engine/config.mjs'
import { readAtlas } from './finish.mjs'
import { givenOf, isCurrent, keyOf, madeWith } from './made.mjs'
import { pastOf } from './past.mjs'
import { brief, Problem } from './problem.mjs'
import { itemsOf, trace } from './trace.mjs'
import { move, writeWhole } from './write.mjs'

/**
 * @typedef {import('./format.mjs').Atlas} Atlas
 * @typedef {import('./format.mjs').Commit} Commit
 * @typedef {Commit & { full: string, returns: boolean }} Step  a commit that can have changed a screen. `returns`: it only
 *   merges what the earlier capture had already
 * @typedef {{ sha: string, subject: string }} Point
 * @typedef {{ top: string, before: Point, after: Point, name: string | null, note: string | null, steps: Step[], all: number,
 *   start: string | null, dirty: string[] }} Range
 *   `name`: of the branch or tag the earlier one was asked for by. `start`: what the first of the commits was
 *   made on, when that is not `before`. `dirty`: files changed and not committed that belong to the later state
 */

/** @typedef {(sha: string, dir: string, atlas: Atlas, some: { full?: boolean, gone?: string[], branch: string | null }) => Promise<void>} Remember  a capture goes into the history */

const day = '\\d{4}-\\d{2}-\\d{2}'
const DATE = new RegExp(`^(${day}([T ]\\d{2}:\\d{2}.*)?|\\d+[ .](second|minute|hour|day|week|month|year)s?[ .]ago|yesterday|last[ .](week|month|year|(mon|tues|wednes|thurs|fri|satur|sun)day))$`, 'i')

/** @param {string} top @param {string[]} args */
const ask = (top, ...args) => {
  try {
    return git(top, ...args)
  } catch {
    return null
  }
}
/** @param {string} top @param {string} name */
const commitOf = (top, name) => (/^-|[\0-\x1f]/.test(name) || !name.trim() ? null : ask(top, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`))
/** @param {string} top @param {string} sha @returns {Point} */
const point = (top, sha) => ({ sha, subject: git(top, 'log', '-1', '--format=%s', sha) })
export const short = (/** @type {string} */ sha) => sha.slice(0, 8)

/** The last commit of a line before a date, or null when the text is no date. @param {string} top @param {string} text @param {string} later */
function lastBefore(top, text, later) {
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text)
  const date = german ? `${german[3]}-${german[2].padStart(2, '0')}-${german[1].padStart(2, '0')}` : text
  if (!DATE.test(date)) return null
  if (/^\d{4}-/.test(date) && Number.isNaN(Date.parse(date.replace(' ', 'T')))) throw new Problem(`${text} is not a date.`)
  // To git a day alone means that day at the present time.
  const found = git(top, 'rev-list', '-1', '--first-parent', `--before=${date.length === 10 && /^\d{4}-/.test(date) ? `${date} 00:00:00` : date}`, later)
  if (!found) throw new Problem(`There is no commit before ${text}.`)
  return found
}

/**
 * The commits of a line that can have changed a screen, the oldest first.
 * @param {string} top @param {string} before @param {string} after @param {string[]} where what `placeOf` answers with @returns {Step[]}
 */
export const stepsOf = (top, before, after, where) =>
  git(top, 'log', '--first-parent', '--reverse', '--abbrev=8', '--format=%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%s%x1e', `${before}..${after}`, ...where)
    .split('\x1e').map((s) => s.trim()).filter(Boolean).map((s) => {
      const [full, sha, parents, author, at, subject] = s.split('\x1f')
      const merged = parents.split(' ').slice(1)
      return { full, sha, author, at, subject, returns: merged.length > 0 && merged.every((p) => ask(top, 'merge-base', '--is-ancestor', p, before) !== null) }
    })

/** For git: the files that can change a screen. The config's folder is the same in every capture. @param {string} own @param {string[]} [paths] seen from the top */
export const placeOf = (own, paths) => ['--', ...(paths?.length ? paths : ['.']), `:(exclude,literal)${own}`]

/**
 * Which two states, and what lies between them.
 * @param {string} root the config's folder @param {{ since: string, to?: string, paths?: string[] }} o @returns {Range}
 */
export function rangeOf(root, { since, to, paths }) {
  let top
  try {
    top = realpathSync.native(git(root, 'rev-parse', '--show-toplevel'))
  } catch (e) {
    throw new Problem(/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT' ? 'This needs git, and git is not installed.' : `${root} is not in a git repository, so there are no earlier commits to capture.`)
  }
  const own = gitPath(top, root)
  if (!own) throw new Problem('The config needs a folder of its own for this, for example atlas/. It is captured with the config of today, so that folder is copied over the one of the earlier commit.')
  const named = (/** @type {string} */ name) => {
    const sha = commitOf(top, name)
    if (!sha) throw new Problem(name === 'HEAD' ? 'There is no commit in this repository yet.' : `There is no commit, branch or tag ${name} in this repository.`)
    return sha
  }
  const after = named(to ?? 'HEAD')
  const asked = commitOf(top, since)
  let before = asked ?? lastBefore(top, since, after)
  if (!before) throw new Problem(`${since} is no commit, branch, tag or date in this repository. A date looks like 2026-12-20 or "5 days ago".`)
  const ref = asked && ['heads', 'tags', 'remotes'].find((kind) => ask(top, 'show-ref', '--verify', '--quiet', `refs/${kind}/${since}`) !== null)
  let name = ref ? since : null
  let note = asked ? null : `The last commit before ${since}`
  if (ask(top, 'merge-base', '--is-ancestor', before, after) === null) {
    const base = ask(top, 'merge-base', before, after)
    if (!base) throw new Problem(`${since} and ${to ?? 'this checkout'} have no commit in common.`)
    note = `${since} has commits that ${to ?? 'this checkout'} does not have. Compared is with where the two parted`
    before = base
    if (ref === 'tags') name = null
  }

  const where = placeOf(own, paths)
  const dirty = to ? [] : git(top, 'status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', ...where).split('\0').filter(Boolean).map((l) => l.slice(3))
  const line = git(top, 'rev-list', '--first-parent', '--reverse', `${before}..${after}`).split('\n').filter(Boolean)
  const steps = stepsOf(top, before, after, where)
  if (!steps.length && !dirty.length)
    throw new Problem(line.length ? `None of the ${line.length} commits between ${short(before)} and ${short(after)} touches ${paths?.length ? 'history.paths of the config' : 'anything but the config'}, so no screen can have changed.`
      : `There is nothing between ${since} and ${to ?? 'this checkout'}: both are ${short(after)}${to ? '' : ', and nothing is changed and not committed'}.`)
  const parent = line.length ? commitOf(top, `${line[0]}^1`) : before
  return { top, before: point(top, before), after: point(top, after), name, note, steps, all: line.length, start: parent === before ? null : parent, dirty }
}

/**
 * A merged pull request by its own title and author: git's line only says that there was one.
 * @param {string} top @param {Step} step @returns {Commit}
 */
function said(top, { full, sha, subject, author, at }) {
  const request = /^Merge pull request (#\d+) from /.exec(subject)
  const title = (request || /^Merge branch .* into /.test(subject)) && git(top, 'log', '-1', '--format=%b', full).split('\n').find((l) => l.trim())?.trim()
  if (!title || /^(#|See merge request|Conflicts:)/.test(title)) return { sha, subject, author, at }
  return { sha, subject: request ? `${title} (${request[1]})` : title, author: git(top, 'log', '-1', '--format=%an', `${full}^2`), at }
}

/**
 * @param {import('./engine/config.mjs').Config} config
 * @param {{ since: string, to?: string, commits?: boolean, out: string, file: string, workers?: number, signal?: AbortSignal,
 *   log?: (line: string) => void, report?: (diff: import('./format.mjs').Diff) => void }} o
 *   `commits`: also find the commit of each change. `file`: the config. `report`: called with the comparison
 *   before that search, which may take long
 */
export async function history(config, { since, to, commits = false, out, file, workers, signal, log = console.log, report = () => {} }) {
  check(config, log)
  // What git reads here, it reads without touching the index.
  process.env.GIT_OPTIONAL_LOCKS = '0'
  if (!config.start) throw new Problem('The config has no start(), only the address of an app that runs already. That one is the same for every commit, so this needs a start() that runs the app of the folder it is in.')
  const root = dirname(file)
  const range = rangeOf(root, { since, to, paths: config.history?.paths })
  const { top, before, after, steps, dirty } = range
  const cwd = process.cwd()
  const place = relative(top, realpathSync.native(cwd))
  if (place.startsWith('..') || isAbsolute(place)) throw new Problem(`Start this inside the repository ${top}: the commands of the config run in the same folder of the copy.`)

  for (const f of config.history?.copy ?? []) if (!existsSync(join(top, f))) throw new Problem(`history.copy: there is no ${f} in ${top}`)

  if (range.note) log(`${range.note}: ${short(before.sha)} ${before.subject}`)
  log(`From ${short(before.sha)} (${before.subject}) to ${to || !dirty.length ? `${short(after.sha)} (${after.subject})` : `this checkout with ${dirty.length} ${dirty.length === 1 ? 'file' : 'files'} not committed`}. ${range.all} ${range.all === 1 ? 'commit' : 'commits'} in between${steps.length < range.all ? `, ${steps.length} of them can have changed a screen` : ''}.`)
  const name = basename(out)
  await sweep(dirname(out), new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?:new|old)-[0-9a-f]+-(\\d+)$`))

  const copy = new Elsewhere({ top, file, cwd, history: config.history, workers, signal, log })
  const past = pastOf(file, config.history)
  /** Whoever asks next needs no capture for what this one saw. @type {Remember} */
  const remember = async (sha, dir, atlas, some) => {
    try {
      await past?.add(dir, { stand: { commit: sha, dirty: null, loose: [] }, atlas, full: true, back: true, log, ...some })
    } catch (e) {
      unlessStopped(signal)
      log(`! ${short(sha)} is not in the history: ${/** @type {Error} */ (e).message.split('\n')[0]}`)
    }
  }
  /** The capture of a commit in the folder where it stays. @param {string} sha @param {string | null} branch */
  const keep = async (sha, branch) => {
    const dir = `${out}-${short(sha)}`
    const key = keyOf(file)
    let atlas
    if (madeWith(dir, key, givenOf(file, config.history?.copy))) {
      atlas = readAtlas(dir)
      log(`${short(sha)} has been captured before: ${dir}${atlas.failed.length ? `\n  ${atlas.failed.length} did not get through then. Delete the folder to try again` : ''}`)
    } else {
      log(`Capturing ${short(sha)} …`)
      // Whoever lists .out-* as captures must not find a half one.
      const [fresh, old] = ['new', 'old'].map((k) => `${out}.${k}-${short(sha)}-${process.pid}`)
      try {
        atlas = await copy.shoot(sha, fresh)
        if (existsSync(dir)) move(dir, old)
        try {
          move(fresh, dir)
        } catch (e) {
          if (existsSync(old)) move(old, dir)
          throw e
        }
      } catch (e) {
        unlessStopped(signal)
        throw e instanceof Problem ? new Problem(`${short(sha)} could not be captured:\n${e.message}`) : e
      } finally {
        for (const d of [fresh, old]) rmSync(d, { recursive: true, force: true, maxRetries: 5 })
      }
      tell(atlas, dir)
      if (ask(top, 'check-ignore', '--quiet', dir) === null) log(`! git does not ignore ${dir}. Put ${gitPath(top, root)}/${name}*/ into .gitignore`)
    }
    await remember(sha, dir, atlas, { branch })
    if (branch && atlas.branch !== branch) writeWhole(join(dir, 'atlas.json'), JSON.stringify({ ...atlas, branch }, null, 1))
    return dir
  }
  const tell = (/** @type {Atlas} */ { screens, failed }, /** @type {string} */ dir) => {
    log(`  ${screens.length} screens${failed.length ? `. ${failed.length} did not get through:` : ''}`)
    for (const f of failed.slice(0, 5)) log(`  ✗ ${f.journey} ${f.device}: ${brief(f.error)}`)
    if (failed.length) log(`  ${failed.length > 5 ? `And ${failed.length - 5} more. ` : ''}What they last saw is in ${join(dir, 'failed')}`)
  }

  try {
    let later = out
    if (to) later = await keep(after.sha, ask(top, 'show-ref', '--verify', '--quiet', `refs/heads/${to}`) !== null || ask(top, 'show-ref', '--verify', '--quiet', `refs/tags/${to}`) !== null ? to : null)
    else if (isCurrent(out, file, config.history?.copy)) log(`${out} shows this checkout as it is.`)
    else {
      log('Capturing this checkout …')
      tell(await shoot({ cwd, file, out, workers, signal }), out)
    }
    const earlier = await keep(before.sha, range.name)
    unlessStopped(signal)
    log('Comparing …')
    const diff = await compare(earlier, later, { sameConfig: true })
    report(diff)
    const result = { diff, earlier, later, open: /** @type {string[]} */ ([]), uncommitted: /** @type {string[]} */ ([]), perhaps: /** @type {{ id: string, commits: string[] }[]} */ ([]), failed: readAtlas(later).failed }
    if (commits) await blame({ range, copy, earlier, later, remember, signal, log }, result)
    return result
  } finally {
    if (signal?.aborted && copy.dir) log('Removing the copy …')
    await copy.close()
  }
}

/**
 * Finds the commits and writes them into the comparison, as far as they are known before each capture: it
 * may be the last thing this process does.
 * @param {{ range: Range, copy: Elsewhere, earlier: string, later: string, remember: Remember, signal?: AbortSignal, log: (line: string) => void }} o
 * @param {{ diff: import('./format.mjs').Diff, open: string[], uncommitted: string[], perhaps: { id: string, commits: string[] }[] }} result `open`: ids of screens and
 *   keys of parts no commit was found for. `uncommitted`: those that changed after the last commit. `perhaps`: or by
 *   one of these
 */
async function blame({ range, copy, earlier, later, remember, signal, log }, result) {
  const { diff } = result
  const { top, steps, dirty, start } = range
  const items = itemsOf(diff)
  if (!items.length) return
  const [first, last] = [earlier, later].map((dir) => ({ dir, atlas: readAtlas(dir) }))
  /** State 0, one for each commit, and what is not committed. @type {(import('./trace.mjs').Taken | null)[]} */
  const states = [start ? null : first, ...steps.map(() => null), ...(dirty.length ? [last] : [])]
  if (!dirty.length) states[steps.length] = last
  /** @type {Map<import('./trace.mjs').Item, import('./trace.mjs').Stretch[]>} */
  const found = new Map()
  const show = shower(states, steps, last)
  const save = () => write({ top, steps, items, found, later, dirty: dirty.length > 0, show }, result)
  if (states.includes(null)) {
    const n = states.filter((s) => !s).length
    log(`Looking for the ${items.length === 1 ? 'commit of 1 change' : `commits of ${items.length} changes`}. At most ${n} ${n === 1 ? 'commit' : 'commits'} to capture.`)
    if (!copy.dir) await copy.open()
  }
  const temp = () => /** @type {string} */ (copy.dir)
  try {
    await trace({
      diff, first, last, states, items, found, dir: temp(),
      async take(at, only, left, ids) {
        save()
        const step = at ? steps[at - 1] : null
        const sha = step?.full ?? /** @type {string} */ (start)
        const dir = join(temp(), `shots-${at}`)
        const line = `  ${short(sha)} ${(step?.subject ?? 'before the first of them').slice(0, 60)}`
        const more = left ? `At most ${left} more.` : 'That was the last one.'
        try {
          const atlas = await copy.shoot(sha, dir, only ?? undefined)
          const failed = new Set(atlas.failed.map((f) => f.journey))
          const gone = ids.filter(({ id, journey }) => !failed.has(journey) && !atlas.screens.some((s) => s.id === id)).map((s) => s.id)
          await remember(sha, dir, atlas, { full: !only, gone: only ? gone : [], branch: null })
          for (const f of ['assets', 'failed']) rmSync(join(dir, f), { recursive: true, force: true, maxRetries: 5 })
          log(`${line}: ${atlas.screens.length} ${atlas.screens.length === 1 ? 'screen' : 'screens'}${atlas.failed.length ? `, ${atlas.failed.length} did not get through` : ''}. ${more}`)
          return { dir, atlas }
        } catch (e) {
          unlessStopped(signal)
          if (!(e instanceof Problem)) throw e
          log(`${line}: cannot be captured (${reason(e.message)}). ${more}`)
          return null
        }
      },
    })
  } finally {
    save()
  }
}

/**
 * Keeps the pictures a change lies between: the captures they are from go with the copy.
 * @param {(import('./trace.mjs').Taken | null)[]} states @param {Step[]} steps @param {import('./trace.mjs').Taken} last
 */
export function shower(states, steps, last) {
  const kept = new Set()
  return (/** @type {number} */ at, /** @type {string} */ id) => {
    const taken = states[at]
    const s = taken?.atlas.screens.find((x) => x.id === id)
    if (!taken || !s) return null
    const { size, varies, lines, parts } = s
    const more = { size, ...(varies ? { varies } : {}), ...(lines ? { lines } : {}), ...(parts ? { parts } : {}) }
    if (taken === last) return { shot: s.shot, thumb: s.thumb, ...more }
    const to = `${STEPS}/${at ? (steps[at - 1]?.sha ?? 'parted') : 'before'}/${id}`
    const [shot, thumb] = /** @type {const} */ (['shot', 'thumb']).map((k) => {
      const file = `${to}/${k}${extname(s[k])}`
      if (!kept.has(file)) {
        mkdirSync(join(last.dir, to), { recursive: true })
        copyFileSync(join(taken.dir, s[k]), join(last.dir, file))
        kept.add(file)
      }
      return file
    })
    return { shot, thumb, ...more }
  }
}

/** The line of a long message that says the most. @param {string} text */
function reason(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  return (lines.find((l) => /^\w*Error\b.*: /.test(l)) ?? lines.find((l) => /\berror\b/i.test(l)) ?? lines.at(-1) ?? '').slice(0, 200)
}

/**
 * @param {{ top: string, steps: Step[], items: import('./trace.mjs').Item[], later: string, dirty: boolean,
 *   found: Map<import('./trace.mjs').Item, import('./trace.mjs').Stretch[]>, show: ReturnType<typeof shower> }} o
 * @param {{ diff: import('./format.mjs').Diff, open: string[], uncommitted: string[], perhaps: { id: string, commits: string[] }[] }} result
 */
export function write({ top, steps, items, found, later, dirty, show }, result) {
  const { diff } = result
  // Somebody may have captured this checkout again meanwhile. Then this is about pictures that are gone.
  const stale = readAtlas(later).capturedAt !== diff.after.capturedAt
  /** @type {Set<Step>} */
  const named = new Set()
  Object.assign(result, { open: [], uncommitted: [], perhaps: [] })
  for (const item of items) {
    const id = item.key ?? item.screen
    const causes = (found.get(item) ?? []).map(({ from, to, look = from }) => ({ look, to, late: dirty && to > steps.length, steps: steps.slice(from, to) }))
    for (const c of causes) if (c.late) c.steps.length ? result.perhaps.push({ id, commits: c.steps.map((s) => s.sha) }) : result.uncommitted.push(id)
    if (!causes.length) result.open.push(id)
    // The format cannot say "or not committed yet", so such a change has no commit there.
    const sure = causes.filter((c) => !c.late)
    // Merging what the earlier capture had already takes back a difference that was never one.
    const real = sure.filter((c) => !c.steps.every((s) => s.returns))
    const by = (real.length ? real : sure).map((c) => ({
      commits: c.steps.map((s) => (named.add(s), s.sha)),
      ...(item.key || stale ? {} : { was: show(c.look, item.screen), now: show(c.to, item.screen) }),
    }))
    const entry = item.key ? diff.shared?.find((s) => s.key === item.key && s.screens.includes(item.screen)) : diff.screens.find((s) => s.id === item.screen)
    if (entry && by.length) entry.by = by
  }
  if (stale) return
  if (named.size) diff.commits = steps.filter((s) => named.has(s)).map((s) => said(top, s))
  writeWhole(join(later, 'diff.json'), JSON.stringify(diff, null, 1))
}
