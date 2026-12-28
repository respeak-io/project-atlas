/**
 * What a product tells the engine, see docs/capture.md. Checked before anything is started.
 *
 * @typedef {import('playwright').Page} Page
 * @typedef {{ base: string, browser: import('playwright').Browser, request: import('playwright').APIRequest,
 *   once: <T>(key: string, make: () => T) => T, memo: Map<string, any>, data: any }} World
 * @typedef {{ actor: string | null, device: string, theme: 'light' | 'dark', locale: string, world: World }} Info
 * @typedef {{ label: string, width: number, height: number, touch?: boolean, scale?: number,
 *   context?: import('playwright').BrowserContextOptions }} DeviceConfig
 * @typedef {{ label: string, context?: (world: World, info: Info) => any }} ActorConfig
 * @typedef {{ page?: Page, device?: string, actor?: string, from?: string | string[] | null, area?: string, group?: string,
 *   theme?: 'light' | 'dark', fold?: boolean, still?: boolean, wait?: number, maxHeight?: number }} ShotOptions
 * @typedef {{ page: Page, device: string, world: World,
 *   go: (path: string, page?: Page) => Promise<unknown>,
 *   open: (actor?: string | null, device?: string) => Promise<Page>,
 *   shot: (id: string, title: string, o?: ShotOptions) => Promise<void> }} Hands
 * @typedef {{ id: string, area: string, group: string, actor?: string, on?: string[], theme?: 'light' | 'dark',
 *   locale?: string, clock?: string, stubs?: Record<string, any> }} Common
 * @typedef {Common & { shots?: string[], run: (hands: Hands) => unknown }} Journey
 * @typedef {Common & Omit<ShotOptions, 'page' | 'device'> & { title: string,
 *   path: string | ((world: World) => string | Promise<string>), setup?: (hands: Omit<Hands, 'shot'>) => unknown }} ScreenConfig
 * @typedef {{ install?: string | string[] | false, copy?: string[], paths?: string[], keep?: boolean, limit?: number }} History  see docs/history.md
 * @typedef {{
 *   product: string, locale?: string, timezone?: string, base?: string, origins?: string[],
 *   devices: Record<string, DeviceConfig>, areas: { id: string, name: string, blurb?: string }[],
 *   actors?: Record<string, string | ActorConfig>, journeys?: Journey[], screens?: ScreenConfig[],
 *   stories?: any[], findings?: any[],
 *   start?: (tools: { freePort: () => Promise<number>, startServer: typeof import('./ports.mjs').startServer }) => any,
 *   stop?: () => unknown, setup?: (world: World) => any,
 *   prepare?: (page: Page, info: Info) => unknown, ready?: (page: Page) => unknown,
 *   broken?: string | ((page: Page) => unknown), expectedFailures?: (RegExp | string)[],
 *   ignoreRequests?: (RegExp | string)[],
 *   stubs?: Record<string, any>, clock?: string, strip?: string[], varies?: string[] | false, grow?: string | boolean,
 *   parts?: Record<string, string> | false, history?: History, maxHeight?: number, audit?: boolean, retries?: number, timeout?: number, workers?: number }} Config
 */
import { Problem } from '../problem.mjs'

const KNOWN = 'product locale timezone base origins devices areas actors journeys screens stories findings start stop setup prepare ready broken expectedFailures ignoreRequests stubs clock strip varies grow maxHeight audit retries timeout workers history parts'.split(' ')
const COMMON = 'id area group actor on theme locale clock stubs'.split(' ')
const JOURNEY = [...COMMON, 'shots', 'run']
const SCREEN = [...COMMON, 'title', 'path', 'setup', 'from', 'fold', 'still', 'wait', 'maxHeight']
const STORY = 'id title who goal device steps draft'.split(' ')
const FINDING = 'id screens title severity status detail'.split(' ')
export const SHOT = 'page device actor from area group theme fold still wait maxHeight'.split(' ')

/** An id names a folder. */
export const goodId = (/** @type {unknown} */ id) => typeof id === 'string' && /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(id) && !/\.$/.test(id)

/** What a disk that does not tell upper from lower case makes of an id. */
export const folder = (/** @type {string} */ id) => id.normalize('NFC').toLowerCase()

/**
 * Throws what would only fail later, or not at all. What the engine does not know may be the
 * config's own business, so that is said and not refused.
 * @param {Config} c @param {(line: string) => void} log
 */
export function check(c, log) {
  if (!c || typeof c !== 'object') throw new Problem('The config has no default export.')
  /** @type {string[]} */
  const wrong = []
  const strange = (/** @type {string} */ at, /** @type {object} */ o, /** @type {string[]} */ known) => {
    const odd = Object.keys(o).filter((k) => !known.includes(k))
    if (odd.length) log(`! ${at}: the engine does not know ${odd.join(', ')}`)
  }
  strange('config', c, KNOWN)
  if (!c.product) wrong.push('product is missing')
  if (!c.base && !c.start) wrong.push('neither base (the address of the running app) nor start() is given')
  /** @param {Map<string, string>} seen @param {string} at @param {string} id */
  const once = (seen, at, id) => {
    const other = seen.get(folder(id))
    if (other === id) wrong.push(`${at}: the id is used twice`)
    else if (other) wrong.push(`${at}: only upper and lower case tell it from ${other}, and on Windows and macOS that is one folder`)
    else seen.set(folder(id), id)
  }
  const devices = Object.entries(c.devices ?? {})
  const sizes = new Map()
  if (!devices.length) wrong.push('devices is empty')
  for (const [id, d] of devices) {
    if (!goodId(id)) wrong.push(`device ${id}: an id is letters, digits, dots and dashes`)
    once(sizes, `device ${id}`, id)
    strange(`device ${id}`, d, ['label', 'width', 'height', 'touch', 'scale', 'context'])
    if (!(d.width > 0 && d.height > 0)) wrong.push(`device ${id}: width and height are missing`)
  }
  const areas = new Set((c.areas ?? []).map((a) => a.id))
  if (!areas.size) wrong.push('areas is empty')
  for (const a of c.areas ?? []) strange(`area ${a.id}`, a, ['id', 'name', 'blurb'])
  for (const [id, a] of Object.entries(c.actors ?? {})) if (a && typeof a === 'object') strange(`actor ${id}`, a, ['label', 'context'])
  if (c.workers !== undefined && !(Number.isInteger(c.workers) && c.workers >= 1 && c.workers <= 64)) wrong.push('workers is a whole number from 1 to 64')
  const all = [...(c.journeys ?? []), ...(c.screens ?? [])]
  if (!all.length) wrong.push('there are no journeys and no screens')
  const { varies } = c
  if (varies !== undefined && varies !== false && !(Array.isArray(varies) && varies.every((s) => typeof s === 'string' && s.trim())))
    wrong.push("varies is a list of selectors, for example ['.game-code'], or false")
  const { parts } = c
  if (parts !== undefined && parts !== false && !(parts && typeof parts === 'object' && !Array.isArray(parts) && Object.entries(parts).every(([name, s]) => name.trim() && typeof s === 'string' && s.trim())))
    wrong.push("parts is a selector for each name, for example { 'Top bar': '.app-bar' }, or false")
  if (c.history !== undefined) wrong.push(...historyProblems(c.history, (o) => strange('history', o, ['install', 'copy', 'paths', 'keep', 'limit'])))
  const seen = new Map()
  for (const j of all) {
    const at = 'run' in j ? `journey ${j.id}` : `screen ${j.id}`
    if (goodId(j.id)) once(seen, at, j.id)
    else wrong.push(`${at}: an id is letters, digits, dots and dashes`)
    if (!areas.has(j.area)) wrong.push(`${at}: there is no area ${j.area}`)
    if (j.actor && !c.actors?.[j.actor]) wrong.push(`${at}: there is no actor ${j.actor}`)
    for (const d of j.on ?? []) if (!c.devices?.[d]) wrong.push(`${at}: there is no device ${d}`)
  }
  for (const j of c.journeys ?? []) {
    strange(`journey ${j.id}`, j, JOURNEY)
    if (typeof j.run !== 'function') wrong.push(`journey ${j.id}: run() is missing`)
  }
  for (const s of c.screens ?? []) {
    strange(`screen ${s.id}`, s, SCREEN)
    if (!s.path) wrong.push(`screen ${s.id}: path is missing`)
    if (!s.title) wrong.push(`screen ${s.id}: title is missing`)
  }
  for (const [what, list, known, ids] of /** @type {[string, any, string[], string][]} */ ([['story', c.stories, STORY, 'steps'], ['finding', c.findings, FINDING, 'screens']])) {
    if (list === undefined) continue
    if (!Array.isArray(list)) wrong.push(`${what === 'story' ? 'stories' : 'findings'} is a list`)
    else for (const x of list) {
      if (!x || typeof x !== 'object') { wrong.push(`a ${what} is an object, not ${x}`); continue }
      strange(`${what} ${x.id}`, x, known)
      if (!Array.isArray(x[ids]) || !x[ids].every((/** @type {unknown} */ id) => typeof id === 'string')) wrong.push(`${what} ${x.id}: ${ids} is a list of screen ids`)
    }
  }
  if (wrong.length) throw new Problem(`The config does not hold together:\n${wrong.map((w) => `  ${w}`).join('\n')}`)
}

/** @param {any} h @param {(o: object) => void} strange @returns {string[]} */
function historyProblems(h, strange) {
  if (!h || typeof h !== 'object' || Array.isArray(h)) return ["history is an object, for example { copy: ['.env'] }"]
  strange(h)
  const text = (/** @type {unknown} */ x) => typeof x === 'string' && !!x.trim()
  const list = (/** @type {unknown} */ x) => Array.isArray(x) && x.every(text)
  // Both are joined to the repository's folder, and what is copied must not land beside the copy.
  const inside = (/** @type {unknown} */ x) => list(x) && /** @type {string[]} */ (x).every((p) => !/^([/\\]|[a-z]:)|(^|[/\\])\.\.([/\\]|$)/i.test(p))
  return [
    ...(h.install === undefined || h.install === false || text(h.install) || list(h.install) ? [] : ["history.install is a command, a list of commands, or false"]),
    ...(['copy', 'paths'].filter((k) => h[k] !== undefined && !inside(h[k])).map((k) => `history.${k} is a list of paths inside the repository, seen from its top folder, for example ['${k === 'copy' ? '.env' : 'src'}']`)),
    ...(h.keep === undefined || typeof h.keep === 'boolean' ? [] : ['history.keep is true or false']),
    ...(h.limit === undefined || h.limit > 0 ? [] : ['history.limit is a number of megabytes']),
  ]
}
