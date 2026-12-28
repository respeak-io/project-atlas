/** What the address says: which folders the viewer opens, and where in the atlas it stands. No DOM. */

/**
 * A folder of this site, with its whole address, or null. Never only the path: one that starts with
 * `//` would be another server's address as soon as something is fetched from it.
 */
export function folder(raw: string, here: string): string | null {
  let url: URL
  try {
    url = new URL(raw, here)
  } catch {
    return null
  }
  const mine = new URL(here)
  // Not `origin`: that is "null" for the schemes a desktop app serves its pages from.
  if (url.protocol !== mine.protocol || url.host !== mine.host) return null
  url.search = url.hash = url.username = url.password = ''
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href
}

/** Part of an address as text; a broken escape stays as it was typed. */
export function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

export const VIEWS = ['map', 'screens', 'stories', 'changes'] as const
export type ViewName = (typeof VIEWS)[number]

export interface State {
  view: ViewName
  /** The screens as a sheet of all of them; otherwise one is large. Means nothing in the other views. */
  sheet: boolean
  story: string | null
  /** What is chosen inside the view: the screen on the map or large, the step of the story (from 1), the change. */
  at: string | null
  /** null: all devices. */
  device: string | null
  /** On the map and on the sheet: every page in its whole height, and not only its first window. */
  full: boolean
  q: string
}

export const START: State = { view: 'map', sheet: false, story: null, at: null, device: null, full: false, q: '' }

interface Known { screen(id: string): boolean; device(id: string): boolean }

/**
 * `#map`, `#screens?at=guest-start--phone`, `#screens?sheet=1`, `#stories/first-round?at=3`, `#changes?device=phone`.
 * `old`: an address from when a screen lay over the other views (`screen=`). It means the screen, large.
 * `gone`: the screen it names, when the atlas has none of that name. Of a story or a change only the atlas and the comparison know.
 */
export function readState(hash: string, known: Known): { state: State; old: boolean; gone: string | null } {
  const [path, query] = hash.replace(/^#/, '').split('?')
  const [name, story] = path.split('/').map(decoded)
  const p = new URLSearchParams(query)
  const device = p.get('device')
  const view = VIEWS.find((v) => v === name) ?? 'map'
  const at = p.get('at')
  const gone = (view === 'map' || view === 'screens') && at && !known.screen(at) ? at : null
  const state: State = {
    view, sheet: view === 'screens' && p.get('sheet') === '1',
    story: (view === 'stories' && story) || null,
    at: gone ? null : at,
    device: device && known.device(device) ? device : null,
    full: p.get('full') === '1',
    q: p.get('q') ?? '',
  }
  const screen = p.get('screen')
  if (!screen || !known.screen(screen)) return { state, old: screen !== null, gone: screen || gone }
  return { state: { ...state, view: 'screens', sheet: false, story: null, at: screen }, old: true, gone: null }
}

export function writeState(s: State): string {
  const p = new URLSearchParams()
  if (s.view === 'screens' && s.sheet) p.set('sheet', '1')
  if (s.at) p.set('at', s.at)
  if (s.device) p.set('device', s.device)
  if (s.full) p.set('full', '1')
  if (s.q) p.set('q', s.q)
  const q = p.toString()
  const story = s.view === 'stories' && s.story ? `/${encodeURIComponent(s.story)}` : ''
  return `#${s.view}${story}${q ? `?${q}` : ''}`
}
