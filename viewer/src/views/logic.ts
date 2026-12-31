/** What the views work out, without a DOM. */
import { moved } from '../../../src/differ.mjs'
import type { Atlas, Cause, Commit, Diff, Edge, Finding, Part, Rect, Screen, Shared, Spot, Story } from '../ctx'

/** The same screen elsewhere: other devices of this theme, other themes on this device. */
export function variants(screens: readonly Screen[], s: Screen): { devices: Screen[]; themes: Screen[] } {
  // An id is `<screen>--<device>`, so a dark twin has to carry a name of its own.
  const plain = (x: Screen) => x.screen.replace(/-(dark|light)$/, '')
  const twin = (x: Screen) => plain(x) === plain(s) || (x.path === s.path && x.title === s.title && x.actor === s.actor)
  return {
    devices: screens.filter((x) => x.screen === s.screen),
    themes: [s, ...screens.filter((x) => x.device === s.device && x.theme !== s.theme && twin(x)).slice(0, 1)]
      .sort((a, b) => Number(a.theme === 'dark') - Number(b.theme === 'dark')),
  }
}

/** An edge with `via: null`, wherever one is shown. */
export const NOT_RECORDED = 'Button not recorded'
/** What the capture keeps of a button's text: it cuts there, also inside a word. */
const KEPT = 80
const cut = (s: string, n: number) => {
  const at = s.lastIndexOf(' ', n)
  return `${s.slice(0, at > n * 0.4 ? at : n).replace(/[\s,;:.–-]+$/, '')}…`
}
/** The words on a button on one line, whole as far as they are known. A card that is a button brings all of its text. */
export function wordsOf(label: string | null | undefined): string {
  const s = (label ?? '').replace(/\s+/g, ' ').replace(/^[\s·•:,|-]+/, '').trim()
  return (label ?? '').length >= KEPT ? cut(s, s.length - 1) : s
}
/** Enough of them to know the button by: the first line, and of that not more than `most` letters. */
export function briefly(label: string | null | undefined, most = 40): string {
  const s = wordsOf((label ?? '').trim().split('\n')[0])
  return s.length > most ? cut(s, most - 1) : s
}
/** An edge or a spot with `like`: the address names another record or query than the one captured. */
export const LIKE = 'Leads to a page of this kind'

export interface Door extends Rect {
  label: string
  /** Set when a click goes somewhere. */
  to: string | null
  /** walked: somebody pressed this one. link: only its address says so. */
  kind: 'walked' | 'link' | 'here' | 'unknown'
  /** For the ones that lead nowhere here: why. */
  why: string
  /** Where the capture went from here without noting the button: it may have been this one. */
  maybe: string[]
  /** `to` is a page of the same kind, not the very one. */
  like: boolean
  /** The page of this app it leads to, when nobody captured that one. */
  gone?: string
  over: number
}

const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** Every door on a screen, in reading order; `taken`: whether there is a picture of the page at a path; `over` puts a small one above the big one it lies in. */
export function doorsOf(s: Screen, spots: readonly Spot[], outs: readonly Edge[], has: (id: string) => boolean, taken: (path: string) => boolean = () => false): Door[] {
  const walked = outs.filter((e) => e.rect && (e.via === 'click' || e.step))
  const lost = outs.filter((e) => !e.via && has(e.to)).map((e) => e.to)
  // A skip link waits outside the page until it is focused.
  const inside = spots.filter((p) => p.x + p.w > 0 && p.y + p.h > 0 && p.x < s.size.w && p.y < s.size.h)
  const doors = inside.map((p): Door => {
    const box = { x: p.x, y: p.y, w: p.w, h: p.h, label: p.label, maybe: [], like: !!p.like, over: 0 }
    if (p.to === s.id) return { ...box, to: null, kind: 'here', why: 'Stays on this screen.' }
    if (p.href?.trim().startsWith('#')) return { ...box, to: null, kind: 'here', why: 'Jumps to a place on this screen.' }
    if (p.to && has(p.to)) return { ...box, to: p.to, kind: walked.some((e) => e.to === p.to && same(e.rect!, p)) ? 'walked' : 'link', why: '' }
    const page = pageOf(p.href)
    if (page && taken(page)) return { ...box, to: null, kind: 'unknown', why: `Leads to ${short(p.href!.trim())}, a page captured only in another state.`, maybe: [] }
    return { ...box, to: null, kind: 'unknown', ...shut(p, lost), ...(page && { gone: page }) }
  })
  for (const e of walked) if (has(e.to) && !doors.some((d) => same(d, e.rect!))) doors.push({ ...e.rect!, label: e.label ?? '', to: e.to, kind: 'walked', why: '', maybe: [], like: !!e.like, over: 0 })
  ;[...doors].sort((a, b) => b.w * b.h - a.w * a.h).forEach((d, i) => (d.over = i))
  return doors.sort((a, b) => a.y - b.y || a.x - b.x)
}

/** Why nothing is known to be behind a door, and what may be. `lost`: where the capture went without noting how. */
export function shut(p: Pick<Spot, 'href'>, lost: string[]): { why: string; maybe: string[] } {
  if (p.href?.trim()) return { why: whereTo(p.href.trim()), maybe: [] }
  return lost.length ? { why: 'The capture did not record which button leads on.', maybe: lost } : { why: 'Nobody has opened this one yet.', maybe: [] }
}

/** The page of this app an address names, without what says where on it: null for a file, and for one that leads elsewhere. */
export function pageOf(href: string | null | undefined): string | null {
  const path = href?.trim().split(/[?#]/)[0]
  if (!path || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path) || /\.(?!html?$)[a-z][a-z\d]{1,4}$/i.test(path)) return null
  return path.replace(/(.)\/$/, '$1')
}

export interface Missing { path: string; label: string; /** How far down the first one is. */ y: number }

/** The pages that doors here lead to and nobody captured, in the order one comes across them. */
export function missingFrom(doors: readonly Door[]): Missing[] {
  const by = new Map<string, Missing>()
  for (const d of doors) if (d.gone && !by.has(d.gone)) by.set(d.gone, { path: d.gone, label: briefly(d.label), y: d.y })
  return [...by.values()]
}

function whereTo(href: string): string {
  if (/^mailto:/i.test(href)) return `Writes an email to ${short(href.slice(7).split('?')[0])}.`
  if (/^tel:/i.test(href)) return `Calls ${short(href.slice(4))}.`
  const out = /^(?:https?:)?\/\/(.+)$/i.exec(href)
  if (out) return `Leads outside the app, to ${short(out[1])}.`
  return `Leads to ${short(href)}, which was not captured.`
}

const short = (s: string, n = 64) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Where to cut a long picture so that `rect` can be seen in a window `win` high. All in CSS pixels. */
export function cropTop(rect: Rect | null, height: number, win: number): number {
  const most = Math.max(0, height - win)
  if (!rect || rect.y + rect.h <= win * 0.92) return 0
  return Math.min(most, Math.max(0, Math.round(rect.y + rect.h / 2 - win * 0.62)))
}

export interface Step {
  /** The story's own screen. */
  told: Screen
  /** The one to show; null when this device does not have it. */
  shown: Screen | null
  /** How the story gets from here to the next one; null when nobody recorded it. */
  edge: Edge | null
}

export function stepsOf(story: Story, device: string, screen: (id: string) => Screen | undefined, outOf: (id: string) => readonly Edge[]): Step[] {
  const told = story.steps.map(screen).filter((s) => s !== undefined)
  const on = told.map((s) => (s.device === device ? s : (screen(`${s.screen}--${device}`) ?? null)))
  return told.map((t, i) => {
    const next = on[i + 1]
    const edge = on[i] && next ? (outOf(on[i].id).find((e) => e.to === next.id) ?? null) : null
    return { told: t, shown: on[i], edge: edge?.rect ? edge : null }
  })
}

export interface Change {
  id: string
  /** broken: there are two pictures, and one of them cannot be read. unknown: the capture broke off before it. */
  state: 'changed' | 'new' | 'removed' | 'broken' | 'unknown'
  changed: number
  screen: Screen
  /** Keys of the shared parts that differ on it as well. */
  parts?: string[]
  /** New, and its journey breaks off in the earlier state. */
  unreached?: boolean
  by?: Cause[]
}

/** What differs, joined to its screen; a removed one is only known to the earlier atlas. `broken`: ids that could not be compared. */
export function changesOf(diff: Diff, now: (id: string) => Screen | undefined, before: Atlas, broken: readonly string[] = []): Change[] {
  const was = new Map(before.screens.map((s) => [s.id, s]))
  const none = (state: 'broken' | 'unknown') => (id: string) => ({ id, state, changed: 0 })
  return [...diff.screens, ...broken.map(none('broken')), ...(diff.unknown ?? []).map(none('unknown'))].flatMap((d): Change[] => {
    if (d.state === 'same') return []
    const screen = d.state === 'removed' ? was.get(d.id) : (now(d.id) ?? (d.state === 'unknown' ? was.get(d.id) : undefined))
    const { parts, unreached, by } = d as Diff['screens'][0]
    return screen ? [{ id: d.id, state: d.state, changed: d.changed, screen, ...(parts?.length ? { parts } : {}), ...(unreached ? { unreached } : {}), ...(by?.length ? { by } : {}) }] : []
  })
}

/** Below this share of the picture, in percent, it is mostly a time, a name or a code. */
export const WORTH = 0.5

export type Group = 'worth' | 'new' | 'removed' | 'broken' | 'unknown' | 'barely'
/** In the order of the list: what somebody came for first, and last what hardly anybody will look at. */
const GROUPS: readonly Group[] = ['worth', 'new', 'removed', 'broken', 'unknown', 'barely']

export const groupOf = (c: Change): Group => (c.state !== 'changed' ? c.state : c.changed >= WORTH ? 'worth' : 'barely')

export type Order = 'commit' | 'size' | 'area'

export interface Sieve {
  area: string | null
  device: string | null
  /** What the search leaves, null for everything. */
  among: ReadonlySet<string> | null
  /** Only screens somebody has written a finding about. */
  noted: ((id: string) => boolean) | null
  order: Order
}

const passes = (p: Sieve) => (s: Screen) => (!p.device || s.device === p.device) && (!p.among || p.among.has(s.id)) && (!p.noted || p.noted(s.id))

/** The list to walk, and how many each area has in it. */
export function pickChanges(all: readonly Change[], p: Sieve, areas: readonly string[]) {
  const pass = passes(p)
  const asked = all.filter((c) => pass(c.screen))
  const counts = new Map<string, number>()
  for (const c of asked) counts.set(c.screen.area, (counts.get(c.screen.area) ?? 0) + 1)
  const at = (c: Change) => {
    const i = areas.indexOf(c.screen.area)
    return i < 0 ? areas.length : i
  }
  const rows = asked
    .filter((c) => !p.area || c.screen.area === p.area)
    .sort((a, b) => (p.order === 'area' ? at(a) - at(b) : 0) || GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b)) || b.changed - a.changed)
  return { rows, counts, total: asked.length }
}

/** A header, a footer, a menu that differs: one entry, however many screens and devices have it. */
export interface SharedPart { key: string; name: string; screens: string[]; changed: number; by: Cause[] }

/** The same part on several devices is one: the key says that it is the same. The one on most screens comes first. */
export function joined(shared: readonly Shared[]): SharedPart[] {
  const out = new Map<string, SharedPart>()
  for (const { key, name, screens, changed, by = [] } of shared) {
    const was = out.get(key)
    if (!was) out.set(key, { key, name, changed, screens: [...new Set(screens)], by: [...by] })
    else Object.assign(was, { screens: [...new Set([...was.screens, ...screens])], changed: Math.max(was.changed, changed), by: [...was.by, ...by] })
  }
  return [...out.values()].sort((a, b) => b.screens.length - a.screens.length || b.changed - a.changed)
}

/** The shared parts on the screens a filter leaves, and how many of them each area has. */
export function pickShared(all: readonly Shared[], p: Sieve, screen: (id: string) => Screen | undefined) {
  const pass = passes(p)
  const seen = new Map<string, Set<string>>()
  const shared = all.flatMap((x) => {
    const asked = x.screens.map(screen).filter((s) => s !== undefined).filter(pass)
    for (const s of asked) seen.set(s.area, (seen.get(s.area) ?? new Set()).add(x.key))
    const screens = asked.filter((s) => !p.area || s.area === p.area).map((s) => s.id)
    return screens.length ? [{ ...x, screens }] : []
  })
  return { shared, counts: new Map([...seen].map(([area, keys]) => [area, keys.size])), total: new Set([...seen.values()].flatMap((keys) => [...keys])).size }
}

/** A line of the list. The same screen has several when several commits changed it; `section` tells them apart. */
export type Row = { id: string; section: string } & ({ change: Change; part?: undefined } | { part: SharedPart; change?: undefined })
export interface Section {
  id: string
  /** What it is about: how much there is to see, an area, or the commits of which one made these changes. */
  about: Group | 'shared' | 'open' | { area: string } | { commits: Commit[] }
  rows: Row[]
}

/** What the address calls a shared part, with the screen it is shown on. No screen has a slash in its id: that is the name of its folder. */
export const partAt = (screen: string, key: string) => `${screen}/${key}`
export function readAt(at: string | null): { id: string | null; part: string | null } {
  const i = at?.indexOf('/') ?? -1
  return i < 0 ? { id: at, part: null } : { id: at!.slice(0, i) || null, part: at!.slice(i + 1) }
}

/** The commits of one change, the newest first. One that the comparison does not list has only its number. */
export function commitsOf(cause: Cause, commits: readonly Commit[]): Commit[] {
  const at = (sha: string) => commits.findIndex((c) => c.sha === sha)
  return [...new Set(cause.commits)].sort((a, b) => at(b) - at(a)).map((sha) => commits[at(sha)] ?? { sha, subject: shortSha(sha), author: '', at: '' })
}
export const shortSha = (sha: string) => sha.slice(0, 8)

/** The changes of one entry, the newest first and each once. Those that one of several commits made come last. */
export function causesOf(by: readonly Cause[] = [], commits: readonly Commit[]): Commit[][] {
  const all = new Map(by.filter((c) => c.commits.length).map((c) => commitsOf(c, commits)).map((c) => [idOf(c), c]))
  const at = (c: Commit[]) => commits.indexOf(c[0])
  return [...all.values()].sort((a, b) => Number(a.length > 1) - Number(b.length > 1) || at(b) - at(a))
}
const idOf = (commits: readonly Commit[]) => commits.map((c) => c.sha).join(' ')

/** What one commit did to a screen: how it looked before and after. null where it was not to be reached. */
export interface Did { was: Screen | null; now: Screen | null }
/** Of the change that a group of the list is about. undefined when nobody kept the pictures. */
export function stepOf(c: Change, section: string, commits: readonly Commit[]): Did | undefined {
  const cause = c.by?.find((x) => x.commits.length && idOf(commitsOf(x, commits)) === section)
  const of = (x: Cause['was']): Screen | null | undefined => {
    if (!x) return x
    const sound = [x.shot, x.thumb].every((p) => typeof p === 'string' && !/^([/\\]|[a-z]+:)|\.\.|\\/i.test(p)) && x.size?.w > 0 && x.size?.h > 0
    return sound ? { ...c.screen, checks: null, shot: x.shot, thumb: x.thumb, size: x.size, varies: Array.isArray(x.varies) ? x.varies : [], lines: Array.isArray(x.lines) ? x.lines : [], parts: Array.isArray(x.parts) ? x.parts : [] } : undefined
  }
  const [was, now] = [of(cause?.was), of(cause?.now)]
  return was === undefined || now === undefined || (!was && !now) ? undefined : { was, now }
}
export const sectionOf = (commits: readonly Commit[]) => idOf(commits)

/** The list in its groups. `changes` in the order to show them in. */
export function sectionsOf(changes: readonly Change[], shared: readonly Shared[], commits: readonly Commit[], order: Order): Section[] {
  const out = new Map<string, Section>()
  const into = (id: string, about: Section['about']) => out.get(id) ?? out.set(id, { id, about, rows: [] }).get(id)!
  const part = (to: Section, p: SharedPart) => to.rows.push({ id: `/${p.key}`, section: to.id, part: p })
  const change = (to: Section, c: Change) => to.rows.push({ id: c.id, section: to.id, change: c })
  if (order !== 'commit') {
    for (const p of joined(shared)) part(into('shared', 'shared'), p)
    for (const c of changes) change(order === 'area' ? into(`area ${c.screen.area}`, { area: c.screen.area }) : into(groupOf(c), groupOf(c)), c)
    return [...out.values()]
  }
  for (const cause of causesOf([...shared, ...changes].flatMap((x) => x.by ?? []), commits)) into(idOf(cause), { commits: cause })
  const under = (by?: readonly Cause[]) => causesOf(by, commits).map(idOf)
  const open = 'open'
  into(open, open)
  // A part that one commit changed on the phone and another on the desktop is under each with its own screens.
  for (const to of out.values()) for (const p of joined(shared.filter((x) => (to.id === open ? !under(x.by).length : under(x.by).includes(to.id))))) part(to, p)
  for (const c of changes) {
    const ids = under(c.by)
    // Nobody can look up what changed a screen that could not be compared.
    if (!ids.length) change(c.state === 'broken' || c.state === 'unknown' ? into(c.state, c.state) : into(open, open), c)
    for (const id of ids) change(into(id, open), c)
  }
  return [...out.values()].filter((s) => s.rows.length)
}

/** The commits that changed no screen, the newest first. None while there is a change nobody has looked up: it may be one of them. */
export function idle(changes: readonly Change[], shared: readonly Shared[], commits: readonly Commit[]): Commit[] {
  const all = [...shared, ...changes.filter((c) => c.state !== 'broken' && c.state !== 'unknown')].map((x) => x.by ?? [])
  if (!all.length || all.some((by) => !by.some((c) => c.commits.length))) return []
  const busy = new Set(all.flat().flatMap((c) => c.commits))
  return commits.filter((c) => !busy.has(c.sha)).reverse()
}

const UNITS = [['year', 31_557_600], ['month', 2_629_800], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60]] as const
/** How long ago, roughly; nothing for a date that is none. */
export function ago(at: string, now = Date.now()): string {
  const s = (now - Date.parse(at)) / 1000
  if (Number.isNaN(s)) return ''
  const unit = UNITS.find(([, long]) => s >= long)
  if (!unit) return 'just now'
  const n = Math.floor(s / unit[1])
  return `${n} ${unit[0]}${n === 1 ? '' : 's'} ago`
}

export const percent = (n: number) => (n >= 10 ? `${Math.round(n)} %` : n >= 0.1 ? `${n.toFixed(1)} %` : '<0.1 %')

const RANK = { blocker: 0, major: 1, minor: 2, polish: 3 }
export const isOpen = (f: Finding) => f.status === 'open' || f.status === 'partly'
export const bySeverity = (a: Finding, b: Finding) => RANK[a.severity] - RANK[b.severity]

export interface Measure { name: string; was: string; now: string; /** -1 worse, 1 better, 0 the same. */ turn: -1 | 0 | 1 }

const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * What differs in every capture and does not count: the boxes of both pictures, inside the larger one.
 * `places` is how many somebody would count: a time and the same time a little wider are one.
 */
export function leftOut(was: Screen, now: Screen): { boxes: Rect[]; places: number } {
  const page = { x: 0, y: 0, w: Math.max(was.size.w, now.size.w), h: Math.max(was.size.h, now.size.h) }
  const there = (r: Rect) => r.w > 0 && r.h > 0 && meet(r, page)
  const boxes = [...(was.varies ?? []), ...(now.varies ?? [])].filter(there)
  let groups: Rect[][] = []
  for (const box of boxes) {
    const near = groups.filter((g) => g.some((o) => meet(o, box)))
    groups = [...groups.filter((g) => !near.includes(g)), [box, ...near.flat()]]
  }
  return { boxes: [...boxes, ...moved(was, now).flat().filter(there)], places: groups.length }
}

/** A shared part in both captures. As in `differ`: when only its class was renamed, the one header is still the header. */
export function pairOf(was: Screen, now: Screen, key: string): [Part | undefined, Part | undefined] {
  const [a, b] = [was.parts ?? [], now.parts ?? []]
  const kind = (p: Part) => p.key.split(/[.#:]/)[0]
  const [then, there] = [a.find((p) => p.key === key), b.find((p) => p.key === key)]
  if (then || !there) return [then, there]
  const alone = (own: Part[], other: Part[]) => own.filter((p) => kind(p) === kind(there) && !other.some((o) => o.key === p.key))
  const like = alone(a, b)
  return [like.length === 1 && alone(b, a).length === 1 ? like[0] : undefined, there]
}

/** Room put into a picture below `at`, so that what follows lies where it does in the other one. */
interface Gap { at: number; by: number }

/**
 * Lays two captures over each other without the shared parts that differ: where one got higher, the other gets as
 * much room, or all below it would seem to have changed. `boxes`: what does not count, laid out like that.
 * `own`: parts that differ on this screen alone. They need room too, but they count.
 * `home`: from there back to a height in the earlier (0) or the later (1) picture.
 */
export function overlaid(was: Screen, now: Screen, parts: readonly string[] = [], own: readonly string[] = []) {
  const gaps: [Gap[], Gap[]] = [[], []]
  const inOrder = (p: ReturnType<typeof pairOf>[]) => p.filter((x) => x[0] || x[1]).sort((p, q) => (p[0] ?? p[1])!.y - (q[0] ?? q[1])!.y)
  const pairs = inOrder(parts.map((key) => pairOf(was, now, key)))
  // A renamed one is in the list twice, by both of its names.
  const mine: typeof pairs = []
  for (const p of own.map((key) => pairOf(was, now, key))) if (![...pairs, ...mine].some((x) => x.some((o, i) => o && o === p[i]))) mine.push(p)
  const to = (i: number, y: number) => y + gaps[i].reduce((n, g) => n + (g.at <= y ? g.by : 0), 0)
  const home = (i: number, y: number) => {
    let left = y
    for (const g of [...gaps[i]].sort((a, b) => a.at - b.at)) if (left > g.at) left = Math.max(g.at, left - g.by)
    return left
  }
  for (const [a, b] of inOrder([...pairs, ...mine])) {
    // A menu at the side has the page beside it, not below it.
    if ((a ?? b)!.w < now.size.w / 2) continue
    const by = (b?.h ?? 0) - (a?.h ?? 0)
    if (!by) continue
    const [i, short, long, size] = by > 0 ? [0, a, b!, was.size] : [1, b, a!, now.size]
    gaps[i].push({ at: short ? short.y + short.h : Math.min(home(i, to(1 - i, long.y)), size.h), by: Math.abs(by) })
  }
  const lines = moved(was, now)
  const boxes = [was, now].flatMap((s, i) => [...(s.varies ?? []), ...lines[i], ...pairs.flatMap((p) => p[i] ?? [])].map((r) => ({ x: r.x, w: r.w, y: to(i, r.y), h: to(i, r.y + r.h) - to(i, r.y) })))
  const high = [was, now].map((s, i) => s.size.h + gaps[i].reduce((n, g) => n + g.by, 0))
  // On a page shorter than the window, what is left below the footer is no page: it only ends elsewhere now.
  const ends = pairs.some(([a, b]) => a && b && (a.y + a.h >= was.size.h - 2 || b.y + b.h >= now.size.h - 2))
  const [low, end] = [Math.min(...high), Math.max(...high)]
  if (end > low && gaps.some((g) => g.length) && (ends || was.size.h === now.size.h)) boxes.push({ x: 0, y: low, w: Math.max(was.size.w, now.size.w), h: end - low })
  return { gaps, boxes, home, size: { w: Math.max(was.size.w, now.size.w), h: Math.max(...high) } }
}

/** All boxes as one shape for `clip-path`, in shares of `page`: a line runs from one to the next and back, which has no width. */
export function shape(boxes: readonly Rect[], page: { w: number; h: number }): string {
  const at = (x: number, y: number) => `${+((x / page.w) * 100).toFixed(3)}% ${+((y / page.h) * 100).toFixed(3)}%`
  return `polygon(nonzero, ${boxes.flatMap((r) => [
    '0 0', at(r.x, r.y), at(r.x + r.w, r.y), at(r.x + r.w, r.y + r.h), at(r.x, r.y + r.h), at(r.x, r.y), '0 0']).join(', ')})`
}

/** The boxes two different screens both have, at about the same place: a clock in a header, not a code one of them brings up. */
export const varyOnBoth = (a: readonly Rect[] = [], b: readonly Rect[] = []): Rect[] =>
  [...a.filter((x) => b.some((y) => meet(x, y))), ...b.filter((x) => a.some((y) => meet(x, y)))]

/** What the checks of two captures say about one screen. Height is only told: longer is not worse. */
export function measures(was: Screen, now: Screen): Measure[] {
  const row = (name: string, a: number, b: number, unit = ''): Measure => ({ name, was: `${a}${unit}`, now: `${b}${unit}`, turn: a === b ? 0 : b < a ? 1 : -1 })
  const out: Measure[] = []
  if (was.checks && now.checks) {
    const [a, b] = [was.checks, now.checks]
    out.push(row('Broken rules', a.violations.length, b.violations.length), row('Texts under 12 px', a.smallText.length, b.smallText.length), row('Wider than the screen', a.overflow, b.overflow, ' px'))
  }
  if (was.size.h !== now.size.h) out.push({ ...row('Page height', was.size.h, now.size.h, ' px'), turn: 0 })
  return out
}

/** What a coding agent needs to find this screen again. One line per fact, whatever the atlas says. */
export function brief(atlas: Atlas, base: string, s: Screen, findings: readonly Finding[]): string {
  const line = (x: string) => x.replace(/\s+/g, ' ').trim()
  const open = findings.filter(isOpen).sort(bySeverity)
  const device = atlas.devices[s.device]
  const c = s.checks
  return [
    `Product: ${line(atlas.product)}`,
    `Screen: ${s.id}`,
    `Title: ${line(s.title)}`,
    `Path: ${line(s.path)}`,
    `Seen by: ${s.actor ? line(atlas.actors[s.actor] ?? s.actor) : 'not recorded'}`,
    `Device: ${line(device?.label ?? s.device)}, ${s.size.w} px wide, ${s.theme} theme`,
    `Captured: ${atlas.capturedAt}${atlas.commit ? `, commit ${atlas.commit}` : ''}${atlas.branch ? `, branch ${line(atlas.branch)}` : ''}`,
    `Atlas: ${base}`,
    `Screenshot: ${s.shot}`,
    ...(s.page ? [`Frozen page: ${s.page}`] : []),
    open.length ? 'Open findings:' : 'Open findings: none',
    ...open.map((f) => `- [${f.severity}, ${f.status}] ${line(f.title)}${f.detail ? `: ${line(f.detail)}` : ''}`),
    ...(c?.violations.length ? ['Accessibility problems:', ...c.violations.map((v) => `- [${v.impact ?? 'unrated'}] ${line(v.help)} (${v.count})`)] : []),
    ...(c?.overflow ? [`Sideways overflow: ${c.overflow} px`] : []),
  ].join('\n')
}

/** Same measure as `atlas compare`: the sum over the channels, so both agree on what a change is. */
const NOTICE = 48

/**
 * Marks the cells of a grid in which two strips of pixels differ. `top` is the strip's first row in
 * the whole picture.
 */
export function markCells(a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, top: number, cell: number, cells: Uint8Array, cols: number, notice = NOTICE): void {
  for (let i = 0, n = Math.min(a.length, b.length); i < n; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) <= notice) continue
    const p = i >> 2
    cells[Math.floor((top + Math.floor(p / w)) / cell) * cols + Math.floor((p % w) / cell)] = 1
  }
}

/**
 * The first place two pictures of one page differ, in shares of the picture. null when they differ
 * from the top or nearly everywhere: then they do not look alike to begin with.
 */
export function firstPlace(cells: Uint8Array, cols: number, bands: readonly [number, number][]): Rect | null {
  const rows = cells.length / cols
  const share = cells.reduce((n, c) => n + c, 0) / cells.length
  const first = bands[0]
  if (!first || share > 0.45) return null
  const [top, end] = [Math.round(first[0] * rows), Math.round(first[1] * rows)]
  let [left, right] = [cols, 0]
  for (let y = top; y < end; y++)
    for (let x = 0; x < cols; x++)
      if (cells[y * cols + x]) [left, right] = [Math.min(left, x), Math.max(right, x + 1)]
  return right > left ? { x: left / cols, y: top / rows, w: (right - left) / cols, h: (end - top) / rows } : null
}

/** One cell of room on every side, so a changed word is not cut out letter by letter. */
export function widen(cells: Uint8Array, cols: number): Uint8Array {
  const rows = cells.length / cols
  const out = new Uint8Array(cells.length)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (!cells[y * cols + x]) continue
      for (let v = Math.max(0, y - 1); v <= Math.min(rows - 1, y + 1); v++) out.fill(1, v * cols + Math.max(0, x - 1), v * cols + Math.min(cols, x + 2))
    }
  return out
}

/** More frames than this on one picture say nothing. */
const MOST = 40

/**
 * Frames around the marked cells, in shares of the picture, from the top down. What lies close together is in
 * one frame, and if there are too many, what lies a little further apart as well.
 */
export function framesOf(cells: Uint8Array, cols: number): Rect[] {
  const rows = cells.length / cols
  for (let reach = 1; ; reach *= 2) {
    const frames = together(islands(cells, cols, reach))
    if (frames.length <= MOST || reach > cols) return frames.sort((a, b) => a.y - b.y || a.x - b.x).map((r) => ({ x: r.x / cols, y: r.y / rows, w: r.w / cols, h: r.h / rows }))
  }
}

/** Two frames closer than this are one, and each keeps this much away from what it is around. In pixels of the page. */
const [CLOSE, AIR] = [12, 6]
/** More of a page than this in frames, and they say nothing. */
const MOSTLY = 0.6

/** The same frames to look at: none touches another, or cuts through the text beside it. None when `most` of the page is in them. */
export function tidied(frames: readonly Rect[], page: { w: number; h: number }): { frames: Rect[]; most: boolean } {
  const wide = frames.map((r) => {
    const [x, y] = [Math.max(0, r.x * page.w - AIR), Math.max(0, r.y * page.h - AIR)]
    return { x, y, w: Math.min(page.w, (r.x + r.w) * page.w + AIR) - x, h: Math.min(page.h, (r.y + r.h) * page.h + AIR) - y }
  })
  const near = (a: Rect, b: Rect) => meet({ x: a.x - CLOSE, y: a.y - CLOSE, w: a.w + 2 * CLOSE, h: a.h + 2 * CLOSE }, b)
  const all = together(wide, near)
  const most = all.reduce((n, r) => n + r.w * r.h, 0) > MOSTLY * page.w * page.h
  return { most, frames: most ? [] : all.map((r) => ({ x: r.x / page.w, y: r.y / page.h, w: r.w / page.w, h: r.h / page.h })) }
}

/** Marked cells no further than `reach` apart, as the box around each such group. */
function islands(cells: Uint8Array, cols: number, reach: number): Rect[] {
  const rows = cells.length / cols
  const left = cells.slice()
  const out: Rect[] = []
  for (let i = left.indexOf(1); i >= 0; i = left.indexOf(1, i)) {
    left[i] = 0
    const open = [i]
    let [x0, y0, x1, y1] = [cols, rows, 0, 0]
    for (let p = open.pop(); p !== undefined; p = open.pop()) {
      const [x, y] = [p % cols, Math.floor(p / cols)]
      ;[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
      for (let v = Math.max(0, y - reach); v <= Math.min(rows - 1, y + reach); v++)
        for (let u = Math.max(0, x - reach); u <= Math.min(cols - 1, x + reach); u++) {
          if (!left[v * cols + u]) continue
          left[v * cols + u] = 0
          open.push(v * cols + u)
        }
    }
    out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 })
  }
  return out
}

/** Two that lie over each other, or one close below the other and about as wide: a picture and its name. */
const belong = (a: Rect, b: Rect) => {
  const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const apart = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h)
  return meet(a, b) || (across >= 0.8 * Math.min(a.w, b.w) && apart <= 3)
}

function together(boxes: readonly Rect[], one = belong): Rect[] {
  const out: Rect[] = []
  for (let box of boxes) {
    for (let i = 0; i < out.length; i++) {
      if (!one(out[i], box)) continue
      const o = out.splice(i, 1)[0]
      const [x, y] = [Math.min(o.x, box.x), Math.min(o.y, box.y)]
      box = { x, y, w: Math.max(o.x + o.w, box.x + box.w) - x, h: Math.max(o.y + o.h, box.y + box.h) - y }
      i = -1
    }
    out.push(box)
  }
  return out
}

/** Bands of rows with a change in them, as [first, end) in rows; close ones are one band. */
export function bands(cells: Uint8Array, cols: number, near = 3): [number, number][] {
  const out: [number, number][] = []
  for (let y = 0; y < cells.length / cols; y++) {
    if (cells.indexOf(1, y * cols) < 0) break
    if (!cells.subarray(y * cols, (y + 1) * cols).includes(1)) continue
    const last = out.at(-1)
    if (last && y - last[1] < near) last[1] = y + 1
    else out.push([y, y + 1])
  }
  return out
}
