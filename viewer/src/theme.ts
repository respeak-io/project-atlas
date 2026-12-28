/**
 * Light or dark, and whose colours. `data-theme` on the root carries the theme, style.css the colours. A host
 * may put its own over them; alone it is the reader's choice, or else the system's.
 */
import { apart, contrast, legible, type Rgb } from './contrast'
import { TOKENS } from './messages'

const CHANGED = 'atlas-theme'
const KEPT = 'atlas-theme'

export type Theme = 'light' | 'dark'
const isTheme = (v: unknown): v is Theme => v === 'light' || v === 'dark'
const dark = matchMedia('(prefers-color-scheme: dark)')
const root = document.documentElement

export const theme = (): Theme => (isTheme(root.dataset.theme) ? root.dataset.theme : dark.matches ? 'dark' : 'light')

function put(to: Theme) {
  root.dataset.theme = to
  // The style sheet says it from here on, see index.html.
  root.style.removeProperty('color-scheme')
  dispatchEvent(new Event(CHANGED))
}

/** Without a host, or with one that stays silent. `asked` comes from the address. */
export function ownTheme(asked: string | null) {
  if (isTheme(asked)) return put(asked)
  put(kept() ?? (dark.matches ? 'dark' : 'light'))
  dark.addEventListener('change', () => kept() ?? put(dark.matches ? 'dark' : 'light'))
}

export function switchTheme() {
  const to = theme() === 'dark' ? 'light' : 'dark'
  try {
    // What the system prefers anyway is no choice: the page then goes on following it.
    if (to === (dark.matches ? 'dark' : 'light')) localStorage.removeItem(KEPT)
    else localStorage.setItem(KEPT, to)
  } catch {
    // No storage in this page: the choice lasts until it is closed.
  }
  put(to)
}

function kept(): Theme | null {
  try {
    const v = localStorage.getItem(KEPT)
    return isTheme(v) ? v : null
  } catch {
    return null
  }
}

/** The host's colours, already checked. What it leaves out is ours again. */
export function wear(to: Theme, tokens: ReadonlyMap<string, string>) {
  for (const name of Object.values(TOKENS)) {
    const v = tokens.get(name)
    if (v) root.style.setProperty(name, v)
    else root.style.removeProperty(name)
  }
  root.dataset.theme = to
  distinct()
  readable()
  put(to)
}

const css = (c: Rgb) => `rgb(${c.join(' ')})`

/** A host's accent may be the colour changes are marked with. */
function distinct() {
  const see = eyes()
  const [warn, route] = ['--warn', '--route'].map((name) => see(getComputedStyle(root).getPropertyValue(name)))
  const to = apart(warn, route)
  if (to !== warn) root.style.setProperty('--warn', css(to))
}

/** A host may use its faint colours for less than text; here all of them are text. */
function readable() {
  const see = eyes()
  const of = (name: string) => see(getComputedStyle(root).getPropertyValue(name))
  const grounds = ['--ground', '--panel', '--field', '--raised'].map(of)
  const picked = of('--picked')
  const ink = of('--ink')
  for (const name of ['--quiet', '--faint', '--route-ink', '--warn', '--bad']) {
    const was = of(name)
    // Only the first of them stands on a chosen row.
    const on = name === '--quiet' ? [...grounds, picked] : grounds
    if (on.some((g) => contrast(was, g) < 4.5)) root.style.setProperty(name, css(legible(was, ink, on)))
  }
}

/** Any colour CSS knows, as numbers: painted once and read back. */
function eyes(): (colour: string) => Rgb {
  const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
  return (colour) => {
    g.fillStyle = colour
    g.fillRect(0, 0, 1, 1)
    const [r, b, c] = g.getImageData(0, 0, 1, 1).data
    return [r, b, c]
  }
}

/** For what is painted once and does not follow the style sheet, such as a canvas. */
export const onTheme = (fn: () => void, signal: AbortSignal) => addEventListener(CHANGED, fn, { signal })
