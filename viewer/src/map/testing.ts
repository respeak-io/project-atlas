/** Small atlases for the tests beside this file. */
import type { Atlas, Edge, Screen } from '../ctx'

export function screen(id: string, o: Partial<Screen> = {}): Screen {
  const [name, device] = id.split('--')
  const wide = device === 'phone' ? { w: 390, h: 844 } : { w: 1440, h: 900 }
  return {
    id, screen: name, device, theme: 'light', area: 'a', group: 'g', title: name, actor: null, locale: 'en', path: `/${name}`,
    journey: null, n: 0, size: wide, clipped: false, shot: '', thumb: '', page: null, spots: '', checks: null, notes: [], ...o,
  }
}

export const edge = (from: string, to: string, o: Partial<Edge> = {}): Edge =>
  ({ from, to, via: 'link', step: false, label: 'Go', rect: { x: 0, y: 0, w: 10, h: 10 }, count: 1, global: false, ...o })

export function atlas(screens: Screen[], edges: Edge[] = [], areas = [...new Set(screens.map((s) => s.area))]): Atlas {
  return {
    format: 'atlas/2', product: 'P', locale: 'en', capturedAt: '2026-01-01T00:00:00Z', commit: null, branch: null,
    devices: { desktop: { label: 'Desktop', width: 1440, height: 900, touch: false }, phone: { label: 'Phone', width: 390, height: 844, touch: true } },
    areas: areas.map((id) => ({ id, name: `Area ${id}`, blurb: '' })), actors: {}, screens, edges, stories: [], findings: [], failed: [],
  }
}
