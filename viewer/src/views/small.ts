/**
 * What a device shows first of each screen, in the size it is shown in. A thumbnail holds the whole page: a long
 * one decodes to a dozen megabytes, and a sheet of 246 of them would stutter. These are made once, in a worker,
 * and kept while the page lives. Where there is no worker or no canvas for it, the thumbnail itself is shown.
 */
import type { Ctx, Screen } from '../ctx'
import { h } from '../dom'
import type { Made, Order } from './small.worker'

/** In pixels. Below it one size does for all: icons in lists differ by a few pixels, and nobody reads in them. */
const LEAST = 100
const MOST = 1000
const AT_ONCE = 6
/** Every new width of the window asks for new ones; the sizes before that are let go. */
const SIZES = 3
/** Beyond that exactly as high as its place: scaled once more, small text would get soft. */
const heightFor = (css: number, long: number) => Math.min(MOST * long, Math.max(LEAST, Math.round(css * devicePixelRatio)))

interface Pic { s: Screen; ratio: number; /** How many windows long: a whole page may be that much higher. */ long: number; made: Map<number, string>; wants: Map<HTMLImageElement, number> }
interface Job { pic: Pic; high: number; url: string; /** Somebody looks at the place it is for. */ now: boolean }

class Smalls {
  private pics = new Map<string, Pic>()
  private jobs: Job[] = []
  private running = new Map<number, Job>()
  private worker: Worker | null = null
  private n = 0
  private broken = typeof OffscreenCanvas === 'undefined'

  constructor(private ctx: Ctx) {
    if (this.broken) return
    try {
      this.worker = new Worker(new URL('./small.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<Made>) => this.done(e.data)
      this.worker.onerror = () => this.giveUp()
    } catch {
      this.broken = true
    }
  }

  /** `full`: of the whole page. */
  of(s: Screen, full = false): Pic {
    const id = full ? `${s.id} full` : s.id
    let p = this.pics.get(id)
    const d = this.ctx.atlas.devices[s.device]
    const first = Math.min(s.size.h, (d.height * s.size.w) / d.width)
    if (!p) this.pics.set(id, (p = { s, ratio: s.size.w / (full ? s.size.h : first), long: full ? s.size.h / first : 1, made: new Map(), wants: new Map() }))
    return p
  }

  /** The nearest there is, in place at once; true when it is large enough. */
  dress(img: HTMLImageElement, p: Pic, high: number): boolean {
    if (this.broken) {
      if (!img.src) img.src = this.ctx.url(p.s.thumb)
      return true
    }
    const sizes = [...p.made.keys()].sort((a, b) => a - b)
    const best = high === LEAST ? sizes[0] : p.made.has(high) ? high : (sizes.find((x) => x >= high) ?? sizes.at(-1))
    const url = best && p.made.get(best)
    if (url && img.src !== url) img.src = url
    return best === high || (high === LEAST && !!best)
  }

  ask(p: Pic, high: number, now: boolean) {
    const has = this.jobs.find((j) => j.pic === p && j.high === high) ?? [...this.running.values()].find((j) => j.pic === p && j.high === high)
    if (has) has.now ||= now
    else if (!p.made.has(high)) this.jobs.push({ pic: p, high, now, url: this.ctx.url(p.s.thumb) })
    this.pump()
  }

  forget() {
    this.jobs = this.jobs.filter((j) => j.now)
  }

  private pump() {
    if (!this.worker) return
    while (this.running.size < AT_ONCE && this.jobs.length) {
      // What was asked for last is what is looked at now.
      let i = this.jobs.findLastIndex((j) => j.now)
      if (i < 0) i = 0
      const [job] = this.jobs.splice(i, 1)
      const n = this.n++
      this.running.set(n, job)
      this.worker.postMessage({ n, url: job.url, ratio: job.pic.ratio, high: job.high } satisfies Order)
    }
  }

  private done({ n, blob }: Made) {
    const job = this.running.get(n)
    this.running.delete(n)
    if (job) {
      // One that cannot be made is shown by the thumbnail, which says best what is wrong with it.
      job.pic.made.set(job.high, blob ? URL.createObjectURL(blob) : this.ctx.url(job.pic.s.thumb))
      this.trim(job.pic, job.high)
      for (const [img, high] of job.pic.wants) if (!img.isConnected || this.dress(img, job.pic, high)) job.pic.wants.delete(img)
    }
    this.pump()
  }

  private trim({ made }: Pic, last: number) {
    for (const [high, url] of made) {
      if (made.size <= SIZES) return
      if (high === LEAST || high === last) continue
      made.delete(high)
      // An image that shows it has read it already.
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    }
  }

  private giveUp() {
    this.broken = true
    this.worker = null
    for (const p of this.pics.values()) for (const img of p.wants.keys()) this.dress(img, p, 0)
    this.jobs = []
  }
}

const stores = new WeakMap<Ctx, Smalls>()
const store = (ctx: Ctx) => stores.get(ctx) ?? stores.set(ctx, new Smalls(ctx)).get(ctx)!
const owners = new WeakMap<Element, { all: Smalls; pic: Pic }>()

let seen: IntersectionObserver | null = null
/** `scrollMargin` reaches into the lists that scroll by themselves; without it they load what is in sight. */
const watch = () => (seen ??= new IntersectionObserver((list) => {
  for (const e of list) {
    const o = owners.get(e.target)
    if (!e.isIntersecting || !o || !e.boundingClientRect.height) continue
    seen!.unobserve(e.target)
    const img = e.target as HTMLImageElement
    const high = heightFor(e.boundingClientRect.height, o.pic.long)
    if (o.all.dress(img, o.pic, high)) continue
    o.pic.wants.set(img, high)
    o.all.ask(o.pic, high, true)
  }
}, { rootMargin: '200px', scrollMargin: '500px' } as IntersectionObserverInit))

/** A picture that is as sharp as its place needs. */
export function smallPicture(ctx: Ctx, s: Screen, full = false): HTMLImageElement {
  // Its place stays empty: the browser's sign for a broken picture says less than the title beside it.
  const img = h('img', { alt: '', decoding: 'sync', draggable: 'false', onerror: () => (img.style.visibility = 'hidden'), onload: () => (img.style.visibility = '') })
  const all = store(ctx)
  const pic = all.of(s, full)
  owners.set(img, { all, pic })
  all.dress(img, pic, Infinity)
  watch().observe(img)
  return img
}

/** Its place has another size now. */
export const resized = (img: Element) => owners.has(img) && (watch().unobserve(img), watch().observe(img))

/** Makes these too, once nothing that is looked at waits. What was asked for in another size and not begun is dropped. */
export function warm(ctx: Ctx, places: readonly { s: Screen; h: number }[], full = false) {
  const all = store(ctx)
  all.forget()
  for (const { s, h } of places) {
    const p = all.of(s, full)
    all.ask(p, heightFor(h, p.long), false)
  }
}
