/** The order in which the screens are walked through, one after the other. No DOM. */
import type { Atlas, Edge, Screen } from '../ctx'

/** One screen of the app, on all devices it was captured on. */
export interface Stop { key: string; area: string; group: string; on: Screen[] }

/** By area and group, as on the map. With a device only what was captured on it. */
export function stopsOf(atlas: Pick<Atlas, 'areas' | 'screens' | 'devices'>, device: string | null): Stop[] {
  const order = Object.keys(atlas.devices)
  return atlas.areas.flatMap((a) => {
    const groups = new Map<string, Map<string, Stop>>()
    for (const s of atlas.screens) {
      if (s.area !== a.id) continue
      const g = groups.get(s.group) ?? groups.set(s.group, new Map()).get(s.group)!
      const stop = g.get(s.screen)
      if (stop) stop.on.push(s)
      else g.set(s.screen, { key: s.screen, area: a.id, group: s.group, on: [s] })
    }
    const all = [...groups.values()].flatMap((g) => [...g.values()])
    for (const stop of all) stop.on.sort((x, y) => order.indexOf(x.device) - order.indexOf(y.device))
    return all.filter((stop) => !device || stop.on.some((s) => s.device === device))
  })
}

/** What a stop shows to somebody who looks at `device`: the nearest thing there is. */
export const shownOn = (stop: Stop, device: string): Screen => stop.on.find((s) => s.device === device) ?? stop.on[0]

/** The ways on, in the order of their buttons on the page, and apart from them what every page's menu leads to. */
export function waysOf(edges: readonly Edge[], has: (id: string) => boolean): { own: Edge[]; menu: Edge[] } {
  const known = edges.filter((e) => has(e.from) && has(e.to))
  // A line of buttons is one line although their middles differ by a pixel or two.
  const line = (e: Edge) => (e.rect ? Math.round((e.rect.y + e.rect.h / 2) / 8) : 1e6)
  return {
    own: known.filter((e) => !e.global).sort((a, b) => line(a) - line(b) || (a.rect?.x ?? 0) - (b.rect?.x ?? 0)),
    menu: known.filter((e) => e.global),
  }
}
