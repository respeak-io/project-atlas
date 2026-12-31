/**
 * The atlas format, see docs/format.md. Types for both sides, and the check every writer runs on
 * what it wrote.
 *
 * @typedef {{ x: number, y: number, w: number, h: number }} Rect
 * @typedef {Rect & { key: string, name: string, over?: true }} Part  a region other screens have too: a header, a footer, a menu. `over`: something lies over some of it
 * @typedef {Rect & { text: string, look: string }} Line  a line of text with something in it that varies: `text` with … in its place, `look` its colours and fonts
 * @typedef {{ label: string, width: number, height: number, touch: boolean }} Device
 * @typedef {{ id: string, name: string, blurb: string }} Area
 * @typedef {{
 *   violations: { id: string, impact: string | null, help: string, count: number, tags?: string[],
 *     nodes?: { target: string, html: string, why: string }[] }[],
 *   unsure: { id: string, count: number }[], overflow: number,
 *   smallText: { at: string, px: number, text: string }[], headings: string[] }} Checks
 * @typedef {{
 *   id: string, screen: string, device: string, theme: 'light' | 'dark', area: string, group: string,
 *   title: string, actor: string | null, locale: string, path: string, journey: string | null, n: number,
 *   size: { w: number, h: number }, window?: number, clipped: boolean, shot: string, thumb: string,
 *   page: string | null, spots: string, checks: Checks | null, notes: string[],
 *   state?: 'dialog' | 'pressed', varies?: Rect[], lines?: Line[], parts?: Part[] }} Screen
 * @typedef {{
 *   from: string, to: string, via: 'click' | 'link' | null, step: boolean, label: string | null,
 *   rect: Rect | null, count: number, global: boolean, like?: boolean }} Edge
 * @typedef {{
 *   id: string, title: string, who: string, goal: string, device: string, steps: string[],
 *   draft: boolean }} Story
 * @typedef {{
 *   id: string, screens: string[], title: string, severity: 'blocker' | 'major' | 'minor' | 'polish',
 *   status: 'open' | 'partly' | 'fixed' | 'wontfix', detail: string }} Finding
 * @typedef {{
 *   format: 'atlas/2', product: string, locale: string, capturedAt: string, commit: string | null,
 *   branch: string | null, devices: Record<string, Device>, areas: Area[],
 *   actors: Record<string, string>, screens: Screen[], edges: Edge[], stories: Story[],
 *   findings: Finding[], failed: { journey: string, device: string, error: string }[] }} Atlas
 * @typedef {{
 *   kind: 'link' | 'button', label: string, x: number, y: number, w: number, h: number,
 *   href: string | null, to: string | null, like?: boolean }} Spot
 * @typedef {{ capturedAt: string, commit: string | null, branch: string | null }} Stamp
 * @typedef {{ sha: string, subject: string, author: string, at: string }} Commit
 * @typedef {Pick<Screen, 'shot' | 'thumb' | 'size' | 'varies' | 'lines' | 'parts'>} Shown  a screen as it was at one commit
 * @typedef {{ commits: string[], was?: Shown | null, now?: Shown | null }} Cause  one change: the commit that made it, or several when
 *   only one of these can have. `was` and `now`: the screen right before and right after, null where it was not to be reached
 * @typedef {{ key: string, name: string, device: string, screens: string[], changed: number, by?: Cause[] }} Shared
 * @typedef {{
 *   format: 'atlas-diff/2', before: Stamp, after: Stamp,
 *   screens: { id: string, state: 'same' | 'changed' | 'new' | 'removed', changed: number, ignored?: number, parts?: string[], unreached?: boolean, by?: Cause[] }[],
 *   unknown?: string[], shared?: Shared[], commits?: Commit[], notes?: string[] }} Diff
 */

export const FORMAT = 'atlas/2'
export const DIFF_FORMAT = 'atlas-diff/2'

/**
 * What is wrong with an atlas, one line each; empty when it holds together. References, not every
 * field's type: a dangling id is what breaks a viewer.
 * @param {any} a
 * @returns {string[]}
 */
export function problems(a) {
  if (a?.format !== FORMAT) return [`format is ${JSON.stringify(a?.format)}, not ${FORMAT}`]
  const object = (/** @type {unknown} */ x) => !!x && typeof x === 'object' && !Array.isArray(x)
  const out = [
    ...['areas', 'screens', 'edges', 'stories', 'findings', 'failed'].filter((k) => !Array.isArray(a[k]) || !a[k].every(object)).map((k) => `${k} is not a list of objects`),
    ...['devices', 'actors'].filter((k) => !object(a[k])).map((k) => `${k} is not an object`),
    ...(Array.isArray(a.stories) ? a.stories : []).filter((/** @type {any} */ s) => object(s) && !Array.isArray(s.steps)).map((/** @type {any} */ s) => `story ${s.id}: steps is not a list`),
    ...(Array.isArray(a.findings) ? a.findings : []).filter((/** @type {any} */ f) => object(f) && !Array.isArray(f.screens)).map((/** @type {any} */ f) => `finding ${f.id}: screens is not a list`),
  ]
  if (out.length) return out
  /** @type {Map<string, Screen>} */
  const byId = new Map()
  const areas = new Set(a.areas.map((/** @type {Area} */ x) => x.id))
  for (const s of /** @type {Screen[]} */ (a.screens)) {
    if (byId.has(s.id)) out.push(`screen ${s.id} twice`)
    byId.set(s.id, s)
    if (s.id !== `${s.screen}--${s.device}`) out.push(`screen ${s.id}: id is not screen--device`)
    if (!areas.has(s.area)) out.push(`screen ${s.id}: no area ${s.area}`)
    if (!a.devices[s.device]) out.push(`screen ${s.id}: no device ${s.device}`)
    if (s.actor && !a.actors[s.actor]) out.push(`screen ${s.id}: no actor ${s.actor}`)
    if (!(s.size?.w > 0 && s.size?.h > 0)) out.push(`screen ${s.id}: no size`)
    if (s.varies !== undefined && !(Array.isArray(s.varies) && s.varies.every((r) => [r?.x, r?.y, r?.w, r?.h].every(Number.isFinite)))) out.push(`screen ${s.id}: varies is not a list of boxes`)
    if (s.lines !== undefined && !(Array.isArray(s.lines) && s.lines.every((l) => typeof l?.text === 'string' && typeof l.look === 'string' && [l.x, l.y, l.w, l.h].every(Number.isFinite)))) out.push(`screen ${s.id}: lines is not a list of boxes with text`)
    if (s.parts !== undefined && !(Array.isArray(s.parts) && s.parts.every((p) => p?.key && typeof p.key === 'string' && typeof p.name === 'string' && [p.x, p.y, p.w, p.h].every(Number.isFinite)))) out.push(`screen ${s.id}: parts is not a list of named boxes`)
    for (const k of /** @type {const} */ (['shot', 'thumb', 'page', 'spots']))
      if (s[k] && /^([/\\]|[a-z]+:)|\.\.|\\/i.test(s[k])) out.push(`screen ${s.id}: ${k} leaves the atlas`)
  }
  const pairs = new Set()
  for (const e of /** @type {Edge[]} */ (a.edges)) {
    const name = `edge ${e.from} → ${e.to}`
    if (pairs.has(name)) out.push(`${name} twice`)
    pairs.add(name)
    const [f, t] = [byId.get(e.from), byId.get(e.to)]
    if (!f || !t) out.push(`${name}: no such screen`)
    else if (f.device !== t.device) out.push(`${name} leaves its device`)
    if (e.via && !e.rect) out.push(`${name}: ${e.via} without a box`)
  }
  for (const s of /** @type {Story[]} */ (a.stories))
    for (const id of s.steps) if (!byId.has(id)) out.push(`story ${s.id}: no screen ${id}`)
  for (const f of /** @type {Finding[]} */ (a.findings))
    for (const id of f.screens) if (!byId.has(id)) out.push(`finding ${f.id}: no screen ${id}`)
  return out
}
