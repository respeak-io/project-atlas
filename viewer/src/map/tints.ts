/** The colours of the map. A canvas knows no tokens, so what they come to is read once and kept until the theme changes. */
import type { Ctx } from '../ctx'
import { hosted } from '../host'
import { theme } from '../theme'

const TOKENS = ['ground', 'panel', 'raised', 'line-strong', 'ink', 'quiet', 'faint', 'route', 'on', 'warn', 'bad'] as const
type Token = (typeof TOKENS)[number]

/** What an area's colour is used for: lightness above or below its fill, and strength. */
const ROLES = {
  dark: { fill: [0, 0.0135], edge: [0.124, 0.034], over: [0.24, 0.05], rule: [0.17, 0.04], name: [0.684, 0.045], group: [0.53, 0.035], dot: [0.5, 0.1] },
  light: { fill: [0, 0.012], edge: [-0.087, 0.03], over: [-0.24, 0.07], rule: [-0.15, 0.045], name: [-0.612, 0.06], group: [-0.49, 0.045], dot: [-0.33, 0.12] },
} as const
export type Role = keyof (typeof ROLES)['dark']

export interface Tints { dark: boolean; font: string; of: Record<Token, string>; area(id: string, role: Role): string }

/** `at`: an element of the page, whose tokens count. */
export function tints(at: Element, ctx: Ctx): Tints {
  const style = getComputedStyle(at)
  const of = Object.fromEntries(TOKENS.map((t) => [t, style.getPropertyValue(`--${t}`).trim()])) as Record<Token, string>
  const dark = theme() === 'dark'
  // A little off the ground, whatever ground a host has.
  const fill = lightness(of.ground) + (dark ? 0.04 : 0.027)
  const quiet = hosted ? 0.85 : 1
  const areas = new Map(ctx.atlas.areas.map((a) => [a.id, Object.fromEntries(Object.entries(ROLES[dark ? 'dark' : 'light']).map(([role, [l, c]]) =>
    [role, `oklch(${Math.min(0.985, Math.max(0, fill + l)).toFixed(3)} ${(c * quiet).toFixed(4)} ${ctx.hue(a.id)})`])) as Record<Role, string>]))
  return { dark, font: style.fontFamily, of, area: (id, role) => areas.get(id)![role] }
}

/** How light a colour is to the eye, 0 to 1, as OKLCH has it. */
function lightness(colour: string): number {
  const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
  g.fillStyle = colour
  g.fillRect(0, 0, 1, 1)
  const [r, b, c] = [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  const [l, m, s] = [0.4122 * r + 0.5363 * b + 0.0515 * c, 0.2119 * r + 0.6807 * b + 0.1074 * c, 0.0883 * r + 0.2817 * b + 0.63 * c].map(Math.cbrt)
  return 0.2105 * l + 0.7936 * m - 0.0041 * s
}
