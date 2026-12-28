/** What a host may say to the viewer, checked. No DOM. The other way round is in host.ts, the list in docs/viewer.md. */
import { VIEWS, type ViewName } from './address'

/** The names in a `look` message, and the variables they become. */
export const TOKENS = {
  ground: '--ground', panel: '--panel', raised: '--raised', field: '--field', line: '--line', lineStrong: '--line-strong',
  ink: '--ink', quiet: '--quiet', faint: '--faint', route: '--route', routeInk: '--route-ink', on: '--on', warn: '--warn', bad: '--bad',
  font: '--font', mono: '--mono',
} as const

export type Heard =
  | { type: 'look'; theme: 'light' | 'dark'; tokens: Map<string, string> }
  | { type: 'go'; hash: string }
  | { type: 'set'; view?: ViewName; device?: string | null }
  | { type: 'do'; act: 'find' }

type Supports = (property: string, value: string) => boolean

const LONG = 300
/** Counted as a colour or a font, and yet none: whatever is around it, or nothing at all. */
const NONE = /^\s*(inherit|initial|unset|revert(-layer)?|currentcolor|transparent)\s*$/i

/** A message, or null for one that is not ours or makes no sense. `supports` is `CSS.supports`. */
export function heard(data: unknown, supports: Supports): Heard | null {
  if (!data || typeof data !== 'object' || (data as { atlas?: unknown }).atlas !== 1) return null
  const m = data as Record<string, unknown>
  switch (m.type) {
    case 'look':
      return m.theme === 'light' || m.theme === 'dark' ? { type: 'look', theme: m.theme, tokens: tokensOf(m.tokens, supports) } : null
    case 'go':
      return typeof m.hash === 'string' && m.hash.length <= 2000 ? { type: 'go', hash: m.hash.startsWith('#') ? m.hash : `#${m.hash}` } : null
    case 'set': {
      const view = VIEWS.find((v) => v === m.view)
      // Whether there is such a device is for whoever knows the atlas.
      const device = m.device === null || typeof m.device === 'string' ? m.device : undefined
      return view || device !== undefined ? { type: 'set', ...(view && { view }), ...(device !== undefined && { device }) } : null
    }
    case 'do':
      return m.act === 'find' ? { type: 'do', act: 'find' } : null
    default:
      return null
  }
}

/** Only names we have, and only values that are a colour or a font and nothing else. */
function tokensOf(raw: unknown, supports: Supports): Map<string, string> {
  const out = new Map<string, string>()
  if (!raw || typeof raw !== 'object') return out
  for (const [name, variable] of Object.entries(TOKENS)) {
    const v = Object.hasOwn(raw, name) ? (raw as Record<string, unknown>)[name] : null
    if (typeof v !== 'string' || !v.trim() || v.length > LONG) continue
    // A `var()` counts as supported whatever is in it, and an address would be fetched.
    if (/var\(|url\(|env\(|attr\(|[;{}]/i.test(v) || NONE.test(v)) continue
    if (supports(name === 'font' || name === 'mono' ? 'font-family' : 'color', v)) out.set(variable, v.trim())
  }
  return out
}
