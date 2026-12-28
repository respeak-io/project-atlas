/** This atlas against an earlier one: read from diff.json, or worked out here, a few screens at a time. */
import { differ } from '../../src/differ.mjs'
import { type Found, isSame, judge } from '../../src/verdict.mjs'
import type { Atlas, Diff, Screen } from './ctx'

type Sources = Parameters<typeof differ>[0]
type Answer = Awaited<ReturnType<typeof differ>>

/** Which capture's picture is missing or damaged; null when nobody knows. */
export type Side = 'earlier' | 'later' | null

/** The two captures and the folders they are in. */
interface Both { at: { earlier: string; later: string }; before: Atlas; after: Atlas }

const AT_ONCE = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1))

/** Compares one pair after the other. Beside the page where the browser lets it, otherwise in it. */
class Lane {
  private worker: Worker | null = null

  constructor() {
    try {
      this.worker = new Worker(new URL('./differ.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      // Forbidden by the page's own rules. `ask` manages without.
    }
  }

  async ask(sources: Sources): Promise<Answer> {
    const { worker } = this
    const got = worker && (await new Promise<Answer | null>((done) => {
      worker.onmessage = (e) => done(e.data)
      worker.onerror = () => done(null)
      worker.postMessage(sources)
    }))
    if (got) return got
    this.end()
    await new Promise((r) => setTimeout(r))
    return differ(sources).catch(() => ({ broken: '' }))
  }

  end() {
    this.worker?.terminate()
    this.worker = null
  }
}

export class Comparison {
  /** Screens whose pictures could not be compared: they are in no state. */
  readonly broken = new Map<string, Side>()
  /** How many pairs had to be compared here, 0 when diff.json had the answer. */
  total = 0
  /** One of the captures was replaced meanwhile: what was compared is partly one, partly the other. */
  outdated = false
  /** All pairs are compared, and the captures were still the same then. */
  private settled = false
  private found = new Map<string, Found>()
  private queue: [Screen, Screen][] = []
  private busy = new Set<[Screen, Screen]>()
  private lanes = new Set<Lane>()
  private listeners = new Set<() => void>()
  private answer: Diff | null = null
  /** One more with every stop, so that what was under way then is not counted. */
  private turn = 0

  private constructor(private tell: (found: ReadonlyMap<string, Found>) => Diff, private both: Both | null) {}

  static read(diff: Diff): Comparison {
    return new Comparison(() => diff, null)
  }

  static start(before: Atlas, after: Atlas, at: Both['at']): Comparison {
    const { pairs, diff } = judge(before, after)
    const c = new Comparison(diff, { at, before, after })
    c.queue = pairs
    c.total = pairs.length
    c.run()
    addEventListener('pagehide', () => c.stop())
    // The browser's Back may bring the page back as it was.
    addEventListener('pageshow', (e) => e.persisted && c.run())
    return c
  }

  /** As far as it is known now. */
  get diff(): Diff {
    return (this.answer ??= this.tell(this.found))
  }

  get done(): number {
    return this.total - this.queue.length - this.busy.size
  }

  get running(): boolean {
    return this.total > 0 && !this.settled
  }

  /** Whether this screen's turn is still to come. */
  waiting(id: string | null): boolean {
    return [...this.queue, ...this.busy].some(([, s]) => s.id === id)
  }

  /** Somebody is looking at this one: it is next. */
  first(id: string | null) {
    const i = this.queue.findIndex(([, s]) => s.id === id)
    if (i > 0) this.queue.unshift(...this.queue.splice(i, 1))
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private run() {
    if (!this.queue.length) return void this.settle(this.turn)
    const lanes = Math.min(AT_ONCE, this.queue.length)
    for (let i = 0; i < lanes; i++) void this.work(this.turn)
  }

  private stop() {
    this.turn++
    for (const lane of this.lanes) lane.end()
    this.lanes.clear()
    this.queue.unshift(...this.busy)
    this.busy.clear()
  }

  private changed() {
    this.answer = null
    for (const fn of [...this.listeners]) fn()
  }

  /** A new capture moves its files over the old ones, `atlas.json` last. */
  private async replaced(): Promise<boolean> {
    const { at, before, after } = this.both!
    const still = await Promise.all(([[at.earlier, before], [at.later, after]] as const).map(async ([base, was]) => {
      const now = await fetch(`${base}atlas.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      return !now || isSame(now, was)
    }))
    return still.includes(false)
  }

  private giveUp() {
    this.stop()
    this.queue = []
    this.found.clear()
    this.broken.clear()
    this.outdated = this.settled = true
    this.changed()
  }

  private async settle(turn: number) {
    if (this.settled) return
    const gone = await this.replaced()
    if (turn !== this.turn || this.settled) return
    if (gone) return this.giveUp()
    this.settled = true
    this.changed()
  }

  private async work(turn: number) {
    const lane = new Lane()
    this.lanes.add(lane)
    for (let pair = this.queue.shift(); pair; pair = this.queue.shift()) {
      this.busy.add(pair)
      const [was, now] = pair
      const { at } = this.both!
      const urls = [at.earlier + was.shot, at.later + now.shot]
      const got = await lane.ask([{ url: urls[0], width: was.size.w, varies: was.varies, parts: was.parts }, { url: urls[1], width: now.size.w, varies: now.varies, parts: now.parts }])
      const gone = got.broken !== undefined && (await this.replaced())
      if (turn !== this.turn) return
      if (gone) return this.giveUp()
      this.busy.delete(pair)
      if (got.broken === undefined) this.found.set(now.id, { share: got.share, ignored: got.ignored, parts: got.parts })
      else this.broken.set(now.id, ([null, 'earlier', 'later'] as const)[urls.indexOf(got.broken) + 1])
      this.changed()
    }
    lane.end()
    this.lanes.delete(lane)
    if (!this.busy.size) void this.settle(turn)
  }
}
