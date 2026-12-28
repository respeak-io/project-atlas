/**
 * Everything that moves: how long, along which curve, and whether at all. Only `transform` and `opacity`
 * change, nothing repeats at rest, and with reduced motion every helper here jumps to the end.
 * style.css has the same times and curves as `--ms-*` and `--ease-*`.
 */
import { h } from './dom'
import type { Seen } from './ctx'
import type { Rect } from '../../src/format.mjs'

/** Milliseconds. `fly` is the longest there is. */
export const MS = { hover: 120, panel: 140, view: 140, slide: 220, step: 240, plan: 200, sort: 420, fly: 460 } as const
export const EASE = { out: 'cubic-bezier(.2, .75, .2, 1)', move: 'cubic-bezier(.32, .72, 0, 1)' } as const

/** The same for a canvas, `t` from 0 to 1. */
export const easeOut = (t: number) => 1 - (1 - t) ** 3
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)
export const mix = (a: Rect, b: Rect, t: number): Rect =>
  ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t })

/** Whether nothing may move. Asked each time: the setting can change while the page is open. */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

interface Way { ms?: number; ease?: string; delay?: number; signal?: AbortSignal; pseudo?: string }

/** `el.animate` that respects reduced motion. Resolves when it is over, also when it was cut short. */
export async function animate(el: Element, frames: Keyframe[], { ms = MS.step, ease = EASE.out, delay = 0, signal, pseudo }: Way = {}): Promise<void> {
  if (calm() || signal?.aborted) return
  const a = el.animate(frames, { duration: ms, easing: ease, delay, fill: 'backwards', pseudoElement: pseudo })
  const stop = () => a.cancel()
  signal?.addEventListener('abort', stop, { once: true })
  await a.finished.catch(() => {})
  signal?.removeEventListener('abort', stop)
}

/**
 * The thumb of a segmented switch: it lies under the button with `aria-current` or `aria-pressed=true` and
 * slides there. Call what this returns after every change; `false` puts it there without moving.
 */
export function slidingThumb(seg: HTMLElement): (moves?: boolean) => void {
  const thumb = h('i', { class: 'seg-thumb', 'aria-hidden': 'true' })
  seg.prepend(thumb)
  seg.classList.add('has-thumb')
  let was: { x: number; w: number } | null = null
  const place = (moves = true) => {
    const on = seg.querySelector<HTMLElement>('[aria-current], [aria-pressed=true]')
    const now = on?.offsetWidth ? { x: on.offsetLeft, w: on.offsetWidth } : null
    thumb.hidden = !now
    if (now && (now.x !== was?.x || now.w !== was.w)) {
      // Where it is seen now, which is between two places when the last slide is not over.
      const [a, b] = [thumb.getBoundingClientRect(), seg.getBoundingClientRect()]
      const from = was && { x: a.left - b.left, w: a.width }
      for (const old of thumb.getAnimations()) old.cancel()
      Object.assign(thumb.style, { left: `${now.x}px`, width: `${now.w}px` })
      if (moves && from) void animate(thumb, [{ transform: `translateX(${from.x - now.x}px) scaleX(${from.w / now.w})` }, { transform: 'none' }], { ms: MS.slide, ease: EASE.move })
    }
    was = now
  }
  // The names of the buttons come and go with the window.
  new ResizeObserver(() => place(false)).observe(seg)
  return place
}

/**
 * The steps of a rectangle becoming another while the picture in it keeps its proportions: `outer` for the
 * box, which lies at `box`, and `inner` for the picture, which is as wide as the box and starts at its top.
 */
export function carried(from: Rect, to: Rect, box: Rect = to, steps = 24): { outer: string[]; inner: string[] } {
  const at = Array.from({ length: steps + 1 }, (_, i) => mix(from, to, easeInOut(i / steps)))
  const n = (v: number) => +v.toFixed(5)
  return {
    outer: at.map((r) => `translate(${n(r.x - box.x)}px, ${n(r.y - box.y)}px) scale(${n(r.w / box.w)}, ${n(r.h / box.h)})`),
    inner: at.map((r) => `scaleY(${n((r.w / box.w) / (r.h / box.h))})`),
  }
}

export interface Carry {
  from: Seen
  to: Seen
  /** Addresses of the same picture: the small one is there at once, the full one lies over it when it has arrived. */
  small: string
  full?: string
  /** What the rectangles are measured in; the picture lies over everything in it. */
  over: HTMLElement
  /** The picture stands where it takes off, and where it lands: now the ones below it can go and come. */
  off?: () => void
  landed?: () => void
  ms?: number
  signal?: AbortSignal
}

/** A picture that takes longer than this to decode takes off without it. */
const DECODE = 120

/** Carries a picture from one place to another and is gone again. Without motion it does nothing. */
export async function carry({ from, to, small, full, over, off, landed, ms = MS.fly, signal }: Carry): Promise<void> {
  if (calm() || signal?.aborted || !(from.w > 0 && from.h > 0 && to.w > 0 && to.h > 0)) return
  // A page may be many windows long. What lies below the edge would only be painted for nobody.
  const seen = (r: Rect): Rect => (r.y < 0 ? r : { ...r, h: Math.min(r.h, Math.max(40, over.clientHeight - r.y)) })
  const [a, b] = [seen(from), seen(to)]
  // Laid out at its largest: scaled up, its corners and its shadow would grow with it.
  const box = a.w > b.w ? a : b
  const { round = 6, rim = 0 } = from.w > to.w ? from : to
  const img = (src: string) => h('img', { src, alt: '', draggable: 'false', decoding: 'sync' })
  const first = img(small)
  // In the page before it is decoded, it would be an empty card for some frames.
  await Promise.race([first.decode().catch(() => {}), new Promise((r) => setTimeout(r, DECODE))])
  if (signal?.aborted) return
  const pics = h('div', { class: 'carry-in' }, first)
  const el = h('div', { class: 'carry', 'aria-hidden': 'true', style: { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, 'border-radius': `${round}px`, '--rim': `${rim}px` } }, pics)
  if (full) {
    const big = img(full)
    // Decoded first: a picture that is decoded while it moves costs the movement.
    big.decode().then(() => pics.append(big), () => {})
  }
  over.append(el)
  off?.()
  const { outer, inner } = carried(a, b, box)
  await Promise.all([
    animate(el, outer.map((transform) => ({ transform })), { ms, ease: 'linear', signal }),
    animate(pics, inner.map((transform) => ({ transform })), { ms, ease: 'linear', signal }),
  ])
  landed?.()
  el.remove()
}
