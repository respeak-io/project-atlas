/** What every view is given. The one place state lives: the address, so any view can be linked to. */
import type { Atlas, Edge, Finding, Rect, Screen, Spot } from '../../src/format.mjs'
import { readState, START, type State, writeState } from './address'
import type { Comparison } from './comparison'
import { type Kind, kindOf } from './device'
import { type Entry, entry, type Hit, search } from './find'
import { readAt } from './views/logic'

export type { Area, Atlas, Cause, Commit, Device, Diff, Edge, Finding, Part, Rect, Screen, Shared, Spot, Story } from '../../src/format.mjs'
export type { State, ViewName } from './address'

/** What can be in front. `one` and `sheet` are the two arrangements of the view `screens`. */
export type Place = 'map' | 'one' | 'sheet' | 'stories' | 'changes'

export const placeOf = (s: State): Place => (s.view === 'screens' ? (s.sheet ? 'sheet' : 'one') : s.view)

/** Where a screen is chosen, digits are its doors; elsewhere they lead to the views. */
export const digitsAreDoors = (s: State): boolean => placeOf(s) === 'one' || (s.view === 'map' && !!s.at)

/** Where the picture of a screen is seen, in pixels of the stage: its round corners, and the dark edge around a phone's. */
export interface Seen extends Rect { round?: number; rim?: number }

export interface View {
  /** The state changed and this view stays in front; `prev` is what it was. Also called for changes made here. */
  update(prev: State): void
  destroy(): void
  /** Where the picture of a screen is seen in this view now; null when it is not. */
  pictureOf?(id: string): Seen | null
  /** Leaves the picture of this screen out while it is on its way, so that it is never seen twice; null: all are there again. */
  without?(id: string | null): void
  /** A view that moves on before the address does: the address now says what is shown. */
  settle?(): void
}

export type Mount = (el: HTMLElement, ctx: Ctx) => View

export interface Used { id: string; label: string; kind: Kind; count: number }

/** One for each area, in the atlas's order: they name a place and never mean a state. */
const HUES = [152, 232, 62, 24, 268, 198, 330, 100, 300, 12, 175, 45]

export class Ctx {
  state: State
  /** What the address named and cannot be shown, until one goes on from there. */
  missed: { id: string; why: string } | null = null
  /** The devices that have screens. */
  readonly devices: readonly Used[]
  /** Opens the search; `from`: the button it was opened with. The shell sets it. */
  find: (from?: Element) => void = () => {}
  /** Before anything is decided by the address. The shell sets it. */
  settle: () => void = () => {}
  private byId: Map<string, Screen>
  private hues: Map<string, number>
  private outs = new Map<string, Edge[]>()
  private ins = new Map<string, Edge[]>()
  private found = new Map<string, Finding[]>()
  private doors = new Map<string, Promise<Spot[]>>()
  private entries: Entry[] | null = null
  /** What was chosen in the views that are not in front. */
  private left = new Map<State['view'], Pick<State, 'at' | 'sheet' | 'story'>>()
  /** Where the screen that is large was opened, for the way back. */
  private origin: State | null = null
  private listeners = new Set<(prev: State) => void>()
  private readers = new Set<() => void>()

  constructor(
    readonly atlas: Atlas,
    readonly base: string,
    readonly before: Atlas | null,
    readonly beforeBase: string,
    readonly compared: Comparison | null,
    /** A comparison was asked for and there is none: the reason, as a sentence. */
    readonly why: string | null = null,
  ) {
    this.byId = new Map(atlas.screens.map((s) => [s.id, s]))
    this.hues = new Map(atlas.areas.map((a, i) => [a.id, HUES[i % HUES.length]]))
    this.devices = Object.entries(atlas.devices)
      .map(([id, d]) => ({ id, label: d.label, kind: kindOf(id, d), count: atlas.screens.filter((s) => s.device === id).length }))
      .filter((d) => d.count)
    const add = <T>(m: Map<string, T[]>, k: string, v: T) => m.get(k)?.push(v) ?? m.set(k, [v])
    for (const e of atlas.edges) {
      add(this.outs, e.from, e)
      add(this.ins, e.to, e)
    }
    for (const f of atlas.findings) for (const id of f.screens) add(this.found, id, f)
    this.state = this.read()
    addEventListener('hashchange', () => this.set(this.read()))
  }

  /** A file of the atlas, as an address. */
  url = (path: string) => this.base + path
  beforeUrl = (path: string) => this.beforeBase + path
  screen = (id: string | null) => (id ? this.byId.get(id) : undefined)
  outOf = (id: string): readonly Edge[] => this.outs.get(id) ?? []
  into = (id: string): readonly Edge[] => this.ins.get(id) ?? []
  findings = (id: string): readonly Finding[] => this.found.get(id) ?? []
  /** The hue of an area, for `--hue` in the style sheet and for the map. */
  hue = (area: string): number => this.hues.get(area) ?? HUES[0]
  kind = (device: string): Kind => this.devices.find((d) => d.id === device)?.kind ?? 'desktop'
  spots(id: string): Promise<Spot[]> {
    let p = this.doors.get(id)
    if (!p) {
      const s = this.byId.get(id)
      p = s ? fetch(this.url(s.spots)).then((r) => (r.ok ? r.json() : [])).then(list) : Promise.resolve([])
      this.doors.set(id, p)
      // The next one to ask tries again.
      p.catch(() => this.doors.delete(id))
    }
    return p
  }

  /** The screens and buttons a search finds, best first. null when nothing is searched for. */
  hits(q: string): Hit[] | null {
    this.entries ??= this.atlas.screens.map((s) => entry(this.atlas, s, this.outOf(s.id)))
    return search(this.entries, q)
  }

  /** How much differs from the earlier capture, as far as it is known: the screens, and each shared part once. null when nothing is compared. */
  changed(): number | null {
    if (!this.compared || this.compared.outdated) return null
    const { screens, shared = [] } = this.compared.diff
    return screens.filter((s) => s.state !== 'same').length + new Set(shared.map((p) => p.key)).size
  }

  onChange(fn: (prev: State) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** The address is another one, also when a view only noted what is chosen in it. */
  onAddress(fn: () => void): void {
    this.readers.add(fn)
  }

  /** Every change of state goes through here. Opening something is a step back undoes; typing is not. */
  go(patch: Partial<State>): void {
    this.settle()
    const was = this.state
    const next = { ...was, ...patch }
    if (next.view !== was.view) {
      this.left.set(was.view, { at: was.at, sheet: was.sheet, story: was.story })
      const then = this.left.get(next.view)
      // The map and the large screen are the same place, near and far.
      const same = (was.view === 'map' && next.view === 'screens') || (was.view === 'screens' && next.view === 'map')
      next.at = patch.at !== undefined ? patch.at : ((same && was.at) || (then?.at ?? null))
      next.sheet = next.view === 'screens' && (patch.sheet ?? (patch.at ? false : (then?.sheet ?? false)))
      next.story = next.view === 'stories' ? (patch.story !== undefined ? patch.story : (then?.story ?? null)) : null
      if (next.view === 'stories' && next.story !== (then?.story ?? null) && patch.at === undefined) next.at = null
    } else if (next.story !== was.story) next.at = patch.at ?? null
    // Another device: what is chosen is the same screen there, in the same step back.
    if (patch.device && patch.device !== was.device && patch.at === undefined) next.at = this.twin(next.at, patch.device) ?? (next.view === 'screens' ? next.at : null)
    const to = this.whole(next)
    const h = writeState(to)
    if (h === writeState(was)) return
    const typing = Object.keys(patch).every((k) => k === 'q')
    history[typing ? 'replaceState' : 'pushState'](null, '', h)
    this.missed = null
    this.set(to)
  }

  /** A screen, large. Its picture flies there from where it is seen. */
  open(id: string): void {
    this.go({ view: 'screens', sheet: false, at: id, q: '' })
  }

  /** The way back, one step nearer to the map: from a large screen to where it was opened, from anything else to the map. */
  close(): void {
    this.settle()
    const { state, origin } = this
    if (placeOf(state) !== 'one' || !origin) return this.go({ view: 'map', q: '' })
    const kept = origin.view === 'map' || origin.view === 'screens' ? state.at : origin.at
    this.go({ view: origin.view, sheet: origin.sheet, story: origin.story, at: kept, q: '' })
  }

  /** The view has already moved on by itself; the address follows, without a step back. */
  note(at: string | null, story = this.state.story): void {
    if (at === this.state.at && story === this.state.story) return
    this.state = { ...this.state, at, story }
    history.replaceState(null, '', writeState(this.state))
    for (const fn of this.readers) fn()
  }

  /** The same screen on another device, null when it was not captured there. Anything else stays. */
  twin(id: string | null, device: string): string | null {
    const s = this.screen(id)
    if (!s || s.device === device) return id
    const there = `${s.screen}--${device}`
    return this.byId.has(there) ? there : null
  }

  /** An address to give away: what is meant, without the filters of whoever copies it. Without `what`: this place. */
  link(what?: Partial<State>): string {
    return new URL(writeState(what ? { ...START, view: this.state.view, ...what } : { ...this.state, q: '' }), location.href).href
  }

  /** The first screen, area by area, on the device that is asked for. */
  private first(device: string | null): string | null {
    const on = this.atlas.screens.filter((s) => !device || s.device === device)
    for (const a of this.atlas.areas) {
      const s = on.find((x) => x.area === a.id)
      if (s) return s.id
    }
    return on[0]?.id ?? null
  }

  /** One large screen is always a certain one. */
  private whole = (s: State): State => (placeOf(s) === 'one' && !this.byId.has(s.at ?? '') ? { ...s, at: this.first(s.device) } : s)

  private set(next: State) {
    const prev = this.state
    this.state = next
    if (placeOf(next) === 'one' && placeOf(prev) !== 'one') this.origin = prev
    for (const fn of [...this.listeners]) fn(prev)
    for (const fn of this.readers) fn()
  }

  /** A story or a change that is named and not there. The views show their first one then. */
  private unknown({ view, story, at }: State): Ctx['missed'] {
    const why = 'is not in this capture'
    if (view === 'stories') return story && !this.atlas.stories.some((t) => t.id === story) ? { id: story, why } : null
    const { id } = readAt(view === 'changes' ? at : null)
    // A screen that is gone since the earlier capture is a change like any other.
    if (id && !this.byId.has(id) && ![this.before, this.compared?.diff].some((x) => x?.screens.some((s) => s.id === id))) return { id, why }
    // While pictures are still being compared nobody can say this.
    const diff = this.compared?.running ? null : this.compared?.diff
    const same = id && diff?.screens.some((s) => s.id === id && s.state === 'same') && !diff.shared?.some((p) => p.screens.includes(id))
    return same ? { id, why: 'did not change' } : null
  }

  private read(): State {
    const { state, old, gone } = readState(location.hash, { screen: (id) => this.byId.has(id), device: (id) => Object.hasOwn(this.atlas.devices, id) })
    const to = this.whole(state)
    this.missed = gone ? { id: gone, why: 'is not in this capture' } : this.unknown(state)
    if (old || gone || to !== state) history.replaceState(null, '', writeState(to))
    return to
  }
}

const list = (v: unknown): Spot[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])
