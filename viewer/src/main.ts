/** Loads the atlas, says so while it does, and hands it to the shell. */
import { problems } from '../../src/format.mjs'
import { isAbout } from '../../src/verdict.mjs'
import { folder } from './address'
import { Comparison } from './comparison'
import { complete } from './complete'
import { type Atlas, Ctx } from './ctx'
import { joinHost, meetHost, passKey } from './host'
import { skeleton, trouble, type Trouble } from './loading'
import { shell } from './shell'
import { wireTips } from './tips'

const app = document.querySelector<HTMLElement>('#app')!
let keys: (e: KeyboardEvent) => void = () => {}

/** The file, or why there is none. */
async function load<T>(url: string, format: string): Promise<{ got: T } | { why: Trouble }> {
  const r = await fetch(url).catch(() => null)
  const code = decodeURI(url)
  if (!r) return { why: { title: 'The atlas cannot be reached', text: 'The server that has it does not answer. If it was “atlas view”, start it again.', code, again: true } }
  if (r.status === 404) return { why: { title: 'There is no atlas here yet', text: 'Capture one with “atlas capture”, then read it again. This is where it was looked for:', code, again: true } }
  if (!r.ok) return { why: { title: 'This atlas cannot be read', text: `The server answered ${r.status} for this file:`, code, again: true } }
  const v = await r.json().catch(() => null)
  if (v?.format === format) return { got: v as T }
  if (typeof v?.format === 'string') return { why: { title: 'This atlas is in another format', text: `It says “${v.format.slice(0, 40)}”, this viewer reads “${format}”. Capture it again with the version of project-atlas this viewer is from.`, code, again: true } }
  return { why: { title: 'This is not an atlas', text: 'The file is there, but it is damaged or something else. Capture it again.', code, again: true } }
}

async function read(): Promise<Ctx | Trouble> {
  const query = new URLSearchParams(location.search)
  const raw = query.get('atlas') ?? './atlas/'
  const base = folder(raw, location.href)
  if (!base) return { title: 'This atlas is on another site', text: 'Only an atlas on the same site as the viewer is opened.', code: raw, again: false }
  const atlas = await load<Atlas>(`${base}atlas.json`, 'atlas/2')
  if ('why' in atlas) return atlas.why
  const against = await other(query.get('before'), base, atlas.got)
  try {
    return new Ctx(complete(atlas.got), base, against.before, against.at, against.compared, against.why)
  } catch (e) {
    return flawed(atlas.got, base, e)
  }
}

/** An atlas something could not be made of. Not asked before: the viewer gets along with much that `problems` finds. */
function flawed(atlas: Atlas, base: string, e: unknown): Trouble {
  const [flaw] = problems(atlas)
  if (!flaw) throw e
  return { title: 'This atlas is damaged', text: `It is incomplete or was changed: ${flaw}. Capture it again.`, code: decodeURI(`${base}atlas.json`), again: true }
}

interface Against { before: Atlas | null; at: string; compared: Comparison | null; why: string | null }

/** The earlier capture, compared with this one. Whatever is wrong with it, the rest works. */
async function other(earlier: string | null, base: string, atlas: Atlas): Promise<Against> {
  const none = (why: string | null): Against => ({ before: null, at: '', compared: null, why })
  if (earlier === null) return none(null)
  const at = folder(earlier, location.href)
  if (!at) return none('Only an atlas on this site can be compared with.')
  const got = await load<Atlas>(`${at}atlas.json`, 'atlas/2')
  if ('why' in got) return none(`The earlier capture cannot be used. ${got.why.title}. ${got.why.text} ${got.why.code}`)
  const before = got.got
  for (const [name, x] of [['earlier', before], ['later', atlas]] as const) {
    const [flaw] = problems(x)
    if (flaw) return none(`Nothing can be compared: the ${name} capture is damaged (${flaw}). Capture it again.`)
  }
  const diff: unknown = await fetch(`${base}diff.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
  // Two folders nobody has compared yet, such as the ones of two worktrees: that happens here.
  const compared = isAbout(diff, before, atlas) ? Comparison.read(diff) : Comparison.start(before, atlas, { earlier: at, later: base })
  return { before, at, compared, why: null }
}

async function start() {
  const reading = read()
  // A page in the wrong colours is worse than none: until the host has said its own, nothing is painted.
  await joinHost()
  let here = false
  void reading.finally(() => (here = true)).catch(() => {})
  await Promise.resolve()
  if (!here) app.replaceChildren(skeleton(location.hash))
  const got = await reading
  if (!(got instanceof Ctx)) return app.replaceChildren(trouble(got))
  try {
    keys = shell(app, got)
  } catch (e) {
    return app.replaceChildren(trouble(flawed(got.atlas, got.base, e)))
  }
  wireTips(app)
  meetHost(got)
}

// Views come and go, and each adds its own listener after the ones before. These two have to be the last to
// see a press, so they line up anew at every one: first the shell, then the host.
const shellKey = (e: KeyboardEvent) => keys(e)
addEventListener('keydown', () => {
  for (const fn of [shellKey, passKey]) {
    removeEventListener('keydown', fn)
    addEventListener('keydown', fn)
  }
}, true)

start().catch((e: unknown) => app.replaceChildren(trouble({ title: 'The atlas could not be shown', text: e instanceof Error ? e.message : String(e), again: true })))
