/** Which ways show, and which screens stay lit. No DOM. */
import type { Edge } from '../ctx'
import type { Layout } from './layout'

type Of = (id: string) => readonly Edge[]
export interface Ways { outs: Edge[]; ins: Edge[] }

/** What the ways are sorted into, and what can be switched on and off. */
const KINDS = ['walked', 'links', 'menu'] as const
export type WayKind = (typeof KINDS)[number]
/** A step of a journey; what a menu or a footer offers on every page; everything else. */
const kindOfWay = (e: Edge): WayKind => (e.step ? 'walked' : e.global ? 'menu' : 'links')

const onMap = (e: Edge, l: Layout) => e.from !== e.to && l.byId.has(e.from) && l.byId.has(e.to)

/** As the buttons stand on the page, the menu last: so numbers and lines read from top to bottom. */
const place = (e: Edge) => (e.global ? 1e9 : 0) + (e.rect ? e.rect.y + e.rect.x / 1e4 : 1e8)

/** The ways out of and into one screen, on this map. Menu links only when asked for. */
export function waysOf(id: string, l: Layout, outOf: Of, into: Of, menus: boolean): Ways {
  const ok = (e: Edge) => (menus || !e.global) && onMap(e, l)
  return {
    outs: outOf(id).filter(ok).sort((a, b) => place(a) - place(b)),
    // Those somebody walked first.
    ins: into(id).filter(ok).sort((a, b) => Number(a.global) - Number(b.global) || Number(isWalk(b)) - Number(isWalk(a))),
  }
}

/** All ways between screens on this map, by kind. */
export function sorted(edges: readonly Edge[], l: Layout): Record<WayKind, Edge[]> {
  const out: Record<WayKind, Edge[]> = { walked: [], links: [], menu: [] }
  for (const e of edges) if (onMap(e, l)) out[kindOfWay(e)].push(e)
  return out
}

/** A press that was recorded, or a step of a journey, is a walk; everything else is an address. */
export const isWalk = (e: Edge): boolean => e.via === 'click' || e.step

/** null: everything. Otherwise the screens that stay as they are while the others step back. */
export function lit(focus: string | null, ways: Ways | null, matches: ReadonlySet<string> | null): Set<string> | null {
  if (!focus && !matches) return null
  const out = new Set(matches ?? [])
  if (focus) out.add(focus)
  for (const e of ways?.outs ?? []) out.add(e.to)
  for (const e of ways?.ins ?? []) out.add(e.from)
  return out
}
