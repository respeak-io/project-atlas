#!/usr/bin/env node
/** The `atlas` command. */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { NOISE } from './differ.mjs'
import { Problem } from './problem.mjs'
import { isAbout } from './verdict.mjs'

const CONFIG = 'atlas/atlas.config.mjs'
const OUT = 'atlas/.out'
const MANUAL = fileURLToPath(new URL('../docs/capture.md', import.meta.url))
const VIEWER = fileURLToPath(new URL('../dist/viewer', import.meta.url))

const USAGE = `atlas install [--with-deps]
    Downloads the browser the captures run in: once per machine, and again when an update needs a
    newer one. --with-deps also installs the system packages a fresh Linux lacks.
atlas capture [filter…] [--config ${CONFIG}] [--out <dir>] [--workers n]
    Opens every screen of the config in the running app. A filter is a part of a journey's or a
    screen's id; the other screens stay as they are.
atlas capture --since <commit> [--to <commit>] [--commits]
    What changed on the screens since a commit, a branch, a tag or a date ("5 days ago"), up to this
    checkout as it is or to another commit. The earlier state is captured in a copy of the repository.
    --commits also finds the commit of each change, which takes several captures.
    Takes --config, --out and --workers as above.
atlas capture --since <commit> [--to <commit>] --known
    The same from the captures there have been, without starting the app. Every capture is kept for it.
atlas history [--config ${CONFIG}] [--pin <commit>] [--unpin <commit>]
    Which commits have been captured, and how much space that takes. A pinned one is never cleared away.
atlas compare <before> [after]
    Which screens changed, written to diff.json in the later one (default ${OUT}).
atlas steady [filter…] [--config ${CONFIG}] [--out <dir>] [--workers n]
    Captures the unchanged app a second time and names what differs all the same, for \`varies\` in
    the config or fixed test data. Changes nothing. Ends with 1 when something differs.
atlas view [dir] [--before <dir>] [--port n]
    Serves an atlas (default ${OUT}) to this machine only and prints the address to open.
atlas skill [--to <dir>]
    Installs the skill that teaches Claude Code to write a config and to use this command.
atlas --version`

/** @template {Record<string, { type: 'string' | 'boolean' }>} T @param {T} options @param {string[]} args */
function parse(options, args) {
  try {
    return parseArgs({ args, allowPositionals: true, options })
  } catch (e) {
    throw new Problem(`${/** @type {Error} */ (e).message}\n\n${USAGE}`)
  }
}

/** @param {string | undefined} raw @param {string} name @param {number} low @param {number} high */
function number(raw, name, low, high) {
  if (raw === undefined) return undefined
  const n = Number(raw)
  if (!Number.isInteger(n) || n < low || n > high) throw new Problem(`--${name} is a whole number from ${low} to ${high}, not ${raw}.`)
  return n
}

/** A command to paste: with paths from here, and quotes where the shell needs them. @param {string} words @param {string[]} paths */
function paste(words, ...paths) {
  const parts = words.split('…')
  return `npx atlas ${parts.map((w, i) => {
    if (!paths[i]) return w
    const way = relative(process.cwd(), paths[i])
    const short = (way && !way.startsWith('..') && !isAbsolute(way) ? way : paths[i]).replaceAll(sep, '/')
    return w + (/[^\w./:~@+-]/.test(short) ? `"${short}"` : short)
  }).join('')}`
}

/** @param {string} dir */
function atlasIn(dir) {
  const full = resolve(dir)
  if (!existsSync(join(full, 'atlas.json'))) throw new Problem(`There is no atlas in ${full} (no atlas.json). Make one with: npx atlas capture`)
  return full
}

/** A project's own Playwright may be another version, and would download another browser. */
function install(/** @type {string[]} */ args) {
  const { values, positionals } = parse({ 'with-deps': { type: 'boolean' } }, args)
  if (positionals.length) throw new Problem(`atlas install takes no ${positionals[0]}.\n\n${USAGE}`)
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js')
  const { status } = spawnSync(process.execPath, [cli, 'install', ...(values['with-deps'] ? ['--with-deps'] : []), 'chromium'], { stdio: 'inherit' })
  if (status === 0) console.log(`The browser is there.${existsSync(CONFIG) ? '' : ` Next: write ${CONFIG}, see ${MANUAL}`}`)
  return status ?? 1
}

const COMMON = /** @type {const} */ ({ config: { type: 'string' }, out: { type: 'string' }, workers: { type: 'string' } })
const HISTORY = /** @type {const} */ ({ since: { type: 'string' }, to: { type: 'string' }, commits: { type: 'boolean' }, known: { type: 'boolean' } })

/** What capture and steady have in common: the config, and Ctrl+C. @param {{ config?: string, out?: string, workers?: string }} values @param {string[]} only */
async function prepare(values, only) {
  const workers = number(values.workers, 'workers', 1, 64)
  const file = resolve(values.config ?? CONFIG)
  if (!existsSync(file)) throw new Problem(`There is no config at ${file}.\nName it with --config <file>, or write one: ${MANUAL}`)
  let config
  try {
    config = (await import(pathToFileURL(file).href)).default
  } catch (e) {
    if (e instanceof SyntaxError) {
      // Node names the line of a syntax error only when it is asked like this.
      const { status, stderr } = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
      throw new Problem(`The config ${file} could not be loaded:\n${status ? stderr.split(/\n\s+at /)[0].trim() : `${e}\nThe file itself is fine, so it is in one it imports.`}`)
    }
    // Where it broke is in the config's own code, so here the stack helps.
    throw new Problem(`The config ${file} could not be loaded:\n${e instanceof Error ? e.stack : e}`)
  }
  if (!config || typeof config !== 'object') throw new Problem(`The config ${file} has no default export. It has to say: export default { … }`)
  const stop = new AbortController()
  let asked = false
  const ask = (/** @type {string} */ signal) => {
    if (asked) process.exit(130)
    asked = true
    stop.abort()
    // The terminal was closed: there is nobody to tell.
    if (signal !== 'SIGHUP') console.log('Stopping. Once more to stop at once.')
  }
  process.on('SIGINT', ask).on('SIGTERM', ask).on('SIGHUP', ask)
  // Started by `--since`, which says so, or has died and can say nothing.
  process.on('message', () => stop.abort()).on('disconnect', () => stop.abort())
  process.channel?.unref()
  const out = values.out ? resolve(values.out) : join(dirname(file), '.out')
  return { config, file, o: { out, only, workers, root: dirname(file), signal: stop.signal } }
}

/** @template T @param {AbortSignal} signal @param {() => Promise<T>} work */
async function stoppable(signal, work) {
  try {
    return await work()
  } catch (e) {
    if (signal.aborted) {
      process.exitCode = 130
      // What start() began may still run and would keep this one alive.
      setTimeout(() => process.exit(), 1000).unref()
    }
    throw e
  }
}

/** @param {string[]} args */
async function runCapture(args) {
  const { values, positionals } = parse({ ...COMMON, ...HISTORY }, args)
  const { since, to, commits } = values
  if (since === undefined && (to !== undefined || commits || values.known)) throw new Problem(`--${values.known ? 'known' : commits ? 'commits' : 'to'} needs --since: from where on?\n\n${USAGE}`)
  if (since !== undefined && positionals.length) throw new Problem(`--since always captures every screen, so it takes no filter (${positionals.join(', ')}).`)
  const { config, file, o } = await prepare(values, positionals)
  if (since !== undefined) return runHistory(config, { ...o, file, since, to, commits: commits || values.known }, values.known)
  const { out, signal } = o
  const { OFF, pastOf, standOf } = await import('./past.mjs')
  const past = process.env[OFF] ? null : pastOf(file, config.history)
  const stand = past && standOf(file)
  const { remember } = await import('./made.mjs')
  const made = o.only.length ? null : remember(file, config.history?.copy)
  const { capture } = await import('./engine/capture.mjs')
  await stoppable(signal, async () => {
    const { atlas, fresh, failed, taken, gone, full } = await capture(config, o)
    made?.(out, atlas.capturedAt)
    if (stand) await keep()
    if (signal.aborted) console.log('Too late to stop: the new atlas was already moving into place.')
    const n = (/** @type {(e: import('./format.mjs').Edge) => boolean} */ f) => atlas.edges.filter(f).length
    console.log(`${fresh} screens captured, ${atlas.screens.length} in the atlas. ${n((e) => e.via === 'click')} clicks, ${n((e) => e.via === 'link')} links.`)
    if (failed.length) {
      console.log(`${failed.length} did not get through: ${failed.map((f) => `${f.journey} ${f.device}`).join(', ')}. What they last saw is in ${join(out, 'failed')}`)
      process.exitCode = 1
    }
    console.log(`Look at it: ${out === resolve(OUT) ? paste('view') : paste('view …', out)}`)

    /** For `--known`. The capture is whole without it. */
    async function keep() {
      // Somebody worked on it meanwhile: nobody can say which state the pictures show.
      if (JSON.stringify(standOf(file)) !== JSON.stringify(stand)) return console.log('! Not in the history: files changed while it was capturing')
      try {
        await past?.add(out, { stand: /** @type {import('./past.mjs').Stand} */ (stand), atlas, taken, gone, full, failed, log: console.log })
      } catch (e) {
        console.log(`! Not in the history: ${/** @type {Error} */ (e).message.split('\n')[0]}`)
      }
    }
  })
}

/** @param {string[]} args */
async function runPast(args) {
  const { values, positionals } = parse({ config: { type: 'string' }, pin: { type: 'string' }, unpin: { type: 'string' } }, args)
  if (positionals.length) throw new Problem(`atlas history takes no ${positionals[0]}.\n\n${USAGE}`)
  const { file, config } = await prepare(values, [])
  const { pastOf } = await import('./past.mjs')
  const { git } = await import('./elsewhere.mjs')
  const past = pastOf(file, config.history)
  if (!past) throw new Problem(`${dirname(file)} is not in a git repository, or has no folder of its own there, so nothing is kept.`)
  try {
    past.settle(git(dirname(file), 'rev-list', '--first-parent', '--reverse', 'HEAD').split('\n'))
  } catch {
    // No commit yet.
  }
  for (const [name, pin] of /** @type {[string | undefined, boolean][]} */ ([[values.pin, true], [values.unpin, false]])) {
    if (name === undefined) continue
    let full = name
    try {
      full = git(dirname(file), 'rev-parse', '--verify', '--quiet', `${name.replace(/^-+/, '')}^{commit}`)
    } catch {
      // Perhaps of a commit that is gone: then its beginning has to do.
    }
    const hits = past.entries().filter((e) => name.length >= 4 && e.commit.startsWith(full))
    if (!hits.length) throw new Problem(`There is no capture of ${name}.`)
    for (const { pin: _, ...e } of hits) past.save({ ...e, ...(pin ? { pin } : {}) })
  }
  const all = past.entries()
  if (!all.length) return console.log('No capture has been kept yet. Every one from now on is.')
  for (const e of all) {
    let subject = 'a commit that is gone'
    try {
      subject = git(dirname(file), 'log', '-1', '--format=%s', e.commit)
    } catch {
      // As it says.
    }
    console.log(`${e.pin ? '*' : ' '} ${e.commit.slice(0, 8)}  ${new Date(e.at).toLocaleString('sv').slice(0, 16)}  ${`${e.taken} of ${e.count}`.padStart(10)}  ${subject.slice(0, 60)}${e.dirty ? '  + not committed' : ''}`)
  }
  const size = past.size()
  console.log(`${all.length} ${all.length === 1 ? 'capture' : 'captures'}, ${size >= 1e6 ? `${(size / 1e6).toFixed(1)} MB` : `${Math.ceil(size / 1e3)} kB`} in ${past.dir}${all.some((e) => e.pin) ? '\n* is pinned' : ''}`)
}

/** @param {import('./engine/config.mjs').Config} config @param {Parameters<typeof import('./history.mjs').history>[1] & { signal: AbortSignal }} o @param {boolean} [known] */
async function runHistory(config, o, known) {
  const { history } = known ? { history: (await import('./known.mjs')).known } : await import('./history.mjs')
  await stoppable(o.signal, async () => {
    const { diff, earlier, later, open, uncommitted, perhaps, failed } = await history(config, { ...o, report: (diff) => report(diff, known) })
    if (o.commits) reportCommits(diff, open, uncommitted, perhaps, !!known)
    // Of the earlier state it is no failure: the config is the one of today.
    if (failed.length) process.exitCode = 1
    console.log(`Look at it: ${paste('view … --before …', later, earlier)}`)
  })
}

/** @param {string[]} args */
async function runSteady(args) {
  const { values, positionals } = parse(COMMON, args)
  const { config, o } = await prepare(values, positionals)
  atlasIn(o.out)
  const { steady } = await import('./steady.mjs')
  const { checked, faint, added, culprits, restless, unknown, failed } = await stoppable(o.signal, () => steady(config, o))
  const some = (/** @type {string[]} */ ids) => `${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ` and ${ids.length - 4} more` : ''}`
  console.log(`\n${restless.length} of ${checked} screens differ although nothing changed.`)
  if (restless.length) process.exitCode = 1
  for (const s of restless) console.log(`  ${s.changed} %  ${s.id}${s.taller ? ` (${Math.abs(s.taller)} px ${s.taller > 0 ? 'taller' : 'shorter'}, so all below it moved)` : ''}${s.by.length ? `: ${s.by.slice(0, 3).join(' | ')}${s.by.length > 3 ? ` and ${s.by.length - 3} more` : ''}` : ''}`)
  if (culprits.length) console.log('\nWhere, the most frequent first:')
  for (const c of culprits) {
    console.log(`  ${c.selector}\n      on ${some(c.screens)}${c.matches > 1 ? `. Finds ${c.matches} elements on a page` : ''}`)
    console.log(c.was === c.now ? `      ${c.now ? `the same text: "${c.now}"` : 'no text'}. It moved or is drawn differently, or the frozen page has something else there` : `      "${c.was}" → "${c.now}"`)
  }
  if (culprits.length) console.log(`\nBest is test data that is the same every time. What cannot be goes into the config: varies: ['${(culprits.find((c) => c.matches === 1) ?? culprits[0]).selector.replaceAll("'", "\\'")}']\nThat hides every change in it, so name the smallest element that differs.`)
  if (faint.length) console.log(`${screensOf(faint.length)} differ${faint.length === 1 ? 's' : ''} by ${NOISE} % or less, which counts as the same: ${some(faint)}`)
  if (added.length) console.log(`Not in the atlas: ${some(added)}`)
  if (failed.length) {
    console.log(`${failed.length} did not get through, so nothing is known of their screens: ${failed.map((f) => `${f.journey} ${f.device}`).join(', ')}${unknown.length ? ` (${some(unknown)})` : ''}`)
    process.exitCode = 1
  }
}

/** @param {string} before @param {string} after */
async function runCompare(before, after) {
  const { compare } = await import('./compare.mjs')
  report(await compare(before, after))
}

const screensOf = (/** @type {number} */ n) => `${n} ${n === 1 ? 'screen' : 'screens'}`

/** A part that many screens share first, once, and then the screens. @param {import('./format.mjs').Diff} diff */
function report({ screens, unknown = [], shared = [] }, unseen = false) {
  for (const s of shared) console.log(`${s.name} changed on ${screensOf(s.screens.length)} (${s.device}): ${s.changed} % of it`)
  const n = (/** @type {string} */ state) => screens.filter((s) => s.state === state).length
  console.log(`${n('changed')} changed, ${n('new')} new, ${n('removed')} removed, ${n('same')} the same${shared.length ? ' apart from that' : ''}`)
  for (const s of screens) if (s.state !== 'same') console.log(`  ${s.state === 'changed' ? `${s.changed} %` : s.state}  ${s.id}`)
  const faint = screens.filter((s) => s.state === 'same' && s.changed > 0).map((s) => s.id)
  if (faint.length) console.log(`${faint.length} of the same differ${faint.length === 1 ? 's' : ''} by ${NOISE} % or less, a few letters perhaps: ${faint.slice(0, 8).join(', ')}${faint.length > 8 ? ` and ${faint.length - 8} more` : ''}`)
  const far = screens.filter((s) => s.unreached).length
  if (far) console.log(`${far} of the new ones: their journeys break off in the earlier state, so they were not there yet or were reached another way`)
  if (unknown.length) console.log(`${unknown.length} not known, because ${unseen ? 'nobody captured them since, or their journeys broke off' : 'their journeys broke off'}: ${unknown.join(', ')}`)
}

/** So many commits a change may be from are listed one by one. */
const FEW = 3

/** @param {import('./format.mjs').Diff} diff @param {string[]} open @param {string[]} uncommitted @param {{ id: string, commits: string[] }[]} perhaps @param {boolean} known from the history */
function reportCommits({ screens, shared = [], commits = [] }, open, uncommitted, perhaps, known) {
  const all = [...shared.map((s) => ({ name: `${s.name} on ${screensOf(s.screens.length)} (${s.device})`, by: s.by })), ...screens.map((s) => ({ name: s.id, by: s.by }))]
  const names = new Map(shared.map((s) => [s.key, s.name]))
  const list = (/** @type {string[]} */ ids) => [...new Set(ids.map((id) => names.get(id) ?? id))].join(', ')
  /** What may be from many commits is said once, and not under each of them. @type {Map<string, string[]>} */
  const wide = new Map()
  for (const { name, by = [] } of all) for (const { commits: any } of by) if (any.length > FEW) wide.set(any.join(' '), [...(wide.get(any.join(' ')) ?? []), name])
  const named = new Set(all.flatMap(({ by = [] }) => by.flatMap((b) => (b.commits.length > FEW ? [] : b.commits))))
  if (named.size) console.log('\nWhich commit changed what:')
  for (const c of commits) {
    if (!named.has(c.sha)) continue
    console.log(`  ${c.sha}  ${c.at.slice(0, 10)}  ${c.author}: ${c.subject}`)
    for (const { name, by = [] } of all)
      for (const { commits: any } of by)
        if (any.length <= FEW && any.includes(c.sha)) console.log(`      ${name}${any.length > 1 ? `  (this one or ${any.filter((x) => x !== c.sha).join(' or ')})` : ''}`)
  }
  for (const [any, names] of wide) {
    const its = any.split(' ')
    console.log(`\nBy one of these ${its.length} commits, none of which was captured by itself: ${its.join(', ')}\n${names.map((n) => `      ${n}`).join('\n')}`)
  }
  if (uncommitted.length) console.log(`\nNot committed yet: ${list(uncommitted)}`)
  /** @type {Map<string, string[]>} */
  const either = new Map()
  for (const p of perhaps) either.set(p.commits.join(' or '), [...(either.get(p.commits.join(' or ')) ?? []), p.id])
  for (const [any, ids] of either) console.log(`\nNot committed yet, or by ${any} (${known ? 'nobody captured' : 'there is no capture of'} ${any.includes(' ') ? 'them' : 'it'} without what is not committed): ${list(ids)}`)
  if (open.length) console.log(`\nNo commit found for: ${list(open)}`)
}

/** Is diff.json about these two captures? @param {string} before @param {string} after */
function fresh(before, after) {
  try {
    const json = (/** @type {string} */ dir, name = 'atlas.json') => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    return isAbout(json(after, 'diff.json'), json(before), json(after))
  } catch {
    return false
  }
}

/** @param {string[]} args */
async function runView(args) {
  const { values, positionals } = parse({ before: { type: 'string' }, port: { type: 'string' } }, args)
  if (positionals.length > 1) throw new Problem(`One folder at a time.\n\n${USAGE}`)
  const port = number(values.port, 'port', 1, 65535)
  const dir = atlasIn(positionals[0] ?? OUT)
  const before = values.before === undefined ? null : atlasIn(values.before)
  const { readAtlas } = await import('./finish.mjs')
  for (const d of [dir, before]) if (d) readAtlas(d)
  if (!existsSync(join(VIEWER, 'index.html'))) throw new Problem(`The viewer has not been built yet. Once, in ${dirname(dirname(VIEWER))}:\n  pnpm install && pnpm build`)
  if (before && !fresh(before, dir)) {
    console.log('Comparing the two …')
    await runCompare(before, dir)
  }
  const { serve } = await import('./serve.mjs')
  let files
  try {
    files = await serve({ '/': VIEWER, '/atlas/': dir, ...(before ? { '/before/': before } : {}) }, { port })
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code
    if (code === 'EADDRINUSE' || code === 'EACCES') throw new Problem(`Port ${port} is taken. Choose another, or leave --port out.`)
    throw e
  }
  console.log(`${files.url}/${before ? '?before=/before/' : ''}\nCtrl+C stops it.`)
}

/** @param {string[]} argv */
async function main([command, ...args]) {
  if (!command || command === 'help' || [command, ...args].some((a) => a === '--help' || a === '-h')) return console.log(USAGE)
  if (['--version', '-v', 'version'].includes(command)) return console.log(createRequire(import.meta.url)('../package.json').version)
  if (command === 'install') return void (process.exitCode = install(args))
  if (command === 'capture') return runCapture(args)
  if (command === 'steady') return runSteady(args)
  if (command === 'history') return runPast(args)
  if (command === 'view') return runView(args)
  if (command === 'skill') {
    const { values, positionals } = parse({ to: { type: 'string' } }, args)
    if (positionals.length) throw new Problem(`Name the folder with --to.\n\n${USAGE}`)
    const { installSkill } = await import('./skill.mjs')
    return console.log(installSkill(values))
  }
  if (command === 'compare') {
    const { positionals: [before, after = OUT, ...more] } = parse({}, args)
    if (!before || more.length) throw new Problem(`Which atlas is the earlier one?\n\n${USAGE}`)
    return runCompare(atlasIn(before), atlasIn(after))
  }
  throw new Problem(`There is no command ${command}.\n\n${USAGE}`)
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e instanceof Problem ? e.message : e)
  process.exitCode ||= 1
})
