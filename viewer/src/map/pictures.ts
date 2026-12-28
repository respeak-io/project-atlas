/**
 * The screenshots, as bitmaps in the size the map shows them in. A long page's thumbnail decodes to a dozen
 * megabytes, so nothing is left to the browser's own cache: a small copy of every screen stays, larger ones of
 * what was looked at last, as far as the budget goes. Small ones have their frame and round corners baked in: a
 * card is then a single `drawImage`.
 */
import { type Card, CARD, FRAME } from './layout'
import { widthOf } from './width'

/** How high the frame's baked copies are, in pixels. Before them comes the size at Fit, after them the pictures as they are. */
const SIZES = [128, 256] as const
/** 0: as high as at Fit. 1, 2: SIZES. 3: the thumbnail as it is. 4: the screenshot as it is. */
export type Tier = 0 | 1 | 2 | 3 | 4
export const FULL: Tier = 4
const BUDGET = 256e6
/** The edge of a phone or a television. Not the token: what is baked does not follow the theme, and black suits both. */
export const BEZEL = '#0b0b0e'

/** The least tier that is sharp enough for a picture whose first window is `need` pixels high. `base`, `thumb`: how high those are. */
export function tierFor(need: number, base: number, thumb: number): Tier {
  const enough = need * 0.96
  if (base >= enough) return 0
  if (SIZES[0] >= enough) return 1
  if (SIZES[1] >= enough) return 2
  return thumb >= enough ? 3 : 4
}

/** Which of the loaded ones to draw: the smallest that is sharp enough, else the sharpest. -1 for none. */
export function pick(loaded: readonly unknown[], want: Tier): number {
  for (let t: number = want; t < loaded.length; t++) if (loaded[t]) return t
  for (let t = want - 1; t >= 0; t--) if (loaded[t]) return t
  return -1
}

/** How long a picture that did not arrive is left alone, by how often that happened. Then for good. */
const AGAIN = [3000, 15000, 60000]

interface Slot {
  bits: (ImageBitmap | null)[]
  busy: Set<Tier>
  used: number
  tier: Tier
  blob: Blob | null
  /** How wide the thumbnail is, 0 until it was decoded once. */
  w: number
  failed: Map<Tier, { times: number; until: number }>
  /** When the first picture came, for fading it in. */
  since: number
}
/** The small copy of every screen, and how wide its thumbnail is. Outlives the map: a second visit is instant. */
export type Smalls = Map<string, { bits: ImageBitmap; w: number }>
/** `raw`: without its frame, which is then for the painter to draw. */
export interface Picture { bits: ImageBitmap; raw: boolean; since: number }
interface Want { card: Card; tier: Tier; far: number }

export class Pictures {
  private slots = new Map<string, Slot>()
  private wants: Want[] = []
  private running = [0, 0]
  private frame = 0
  private dead = false
  private told = false
  private base = 0
  /** Pixels of the screenshot for one CSS pixel, by device: one capture takes them all alike. */
  private density = new Map<string, number>()
  private asked = new Set<string>()
  private shots = new Map<string, Promise<Blob>>()

  constructor(private url: (path: string) => string, private smalls: Smalls, private ready: () => void) {}

  private slot(card: Card): Slot {
    const id = keyOf(card)
    let s = this.slots.get(id)
    if (!s) {
      const small = this.smalls.get(id)
      this.slots.set(id, (s = { bits: [small?.bits ?? null, null, null, null, null], busy: new Set(), used: 0, tier: 0, blob: null, w: small?.w ?? 0, failed: new Map(), since: small ? -1e9 : 0 }))
    }
    return s
  }

  private down = (s: Slot, t: Tier) => performance.now() < (s.failed.get(t)?.until ?? 0)

  /** How high the first window of a page is at Fit, in pixels. Copies of another height are made anew when nothing else waits. */
  fit(height: number) {
    this.base = Math.max(24, Math.round(height))
  }

  begin() {
    this.frame++
    this.wants = []
  }

  /** The best there is now; asks for the right one if that is another, or for `most` if that is less. `far`: smaller comes first. */
  get(card: Card, need: number, far: number, most: Tier): Picture | null {
    const s = this.slot(card)
    s.used = this.frame
    // Until it was decoded once, a thumbnail is about as wide as `finish` makes it.
    const thumb = ((s.w || Math.min(720, card.s.size.w)) / card.pic.w) * CARD
    let want = tierFor(need, this.base, thumb)
    // The next smaller one is better than none.
    while (want && this.down(s, want)) want--
    s.tier = want
    const has = pick(s.bits, want)
    if (has < 0) {
      if (!this.down(s, 0)) this.wants.push({ card, tier: 0, far })
    } else if (has < Math.min(want, most)) this.wants.push({ card, tier: Math.min(want, most) as Tier, far: far + 1e6 })
    const bits = s.bits[has]
    return bits ? { bits, raw: has > 2, since: s.since } : null
  }

  /** Whether the thumbnail is too small for how a card was asked for last. */
  short = (card: Card): boolean => this.slot(card).tier === FULL

  /** A piece of a long page as sharp as there is; asks for it when `now`. */
  piece(card: Card, far: number, now: boolean): Picture | null {
    const s = this.slot(card)
    s.used = this.frame
    s.tier = FULL
    const bits = s.bits[FULL]
    if (bits) return { bits, raw: true, since: s.since }
    if (now && !this.down(s, FULL)) this.wants.push({ card, tier: FULL, far: far + 1e6 })
    return null
  }

  /** Nothing came, and it will not be asked for again now. */
  failed(card: Card): boolean {
    const s = this.slot(card)
    return s.bits.every((b) => !b) && this.down(s, 0)
  }

  /** Also what is not in view gets its small copy, once nothing else waits, and in the size it is shown in. */
  rest(cards: readonly Card[]) {
    if (this.wants.length) return
    for (const card of cards) {
      const s = this.slot(card)
      const small = s.bits[0]
      const goal = this.base * (card.h / CARD)
      if (!this.down(s, 0) && (!small || Math.abs(small.height - goal) > goal * 0.02)) this.wants.push({ card, tier: 0, far: card.n })
    }
    for (const card of cards) if (!this.asked.has(card.s.device)) void this.learn(card)
  }

  /** How far one may go in: a CSS pixel in pixels of the sharpest picture. */
  sharp = (device: string): number => this.density.get(device) ?? 1

  /** After a frame: start what it asked for, let go of what it did not. */
  end() {
    this.wants.sort((a, b) => a.far - b.far)
    for (const w of this.wants) {
      const kind = w.tier === FULL ? 1 : 0
      if (this.running[kind] >= (kind ? 2 : 12)) continue
      const s = this.slot(w.card)
      if (!s.busy.has(w.tier)) void this.load(w.card, w.tier, s, kind)
    }
    this.sweep()
  }

  private sweep() {
    const spare = (s: Slot, t: Tier) => s.used !== this.frame || (s.tier < t && !!s.bits[s.tier])
    const have = [...this.slots.values()].flatMap((s) => ([1, 2, 3, 4] as const).filter((t) => s.bits[t]).map((t) => ({ s, t })))
    have.sort((a, b) => b.s.used - a.s.used)
    let sum = 0
    for (const { s, t } of have) {
      const bits = s.bits[t]!
      sum += bits.width * bits.height * 4
      if (spare(s, t) && sum > BUDGET) {
        bits.close()
        s.bits[t] = null
      }
    }
  }

  private keep(card: Card, s: Slot, tier: Tier, bits: ImageBitmap) {
    s.bits[tier]?.close()
    s.bits[tier] = bits
    s.since ||= performance.now()
    if (!tier) this.smalls.set(keyOf(card), { bits, w: s.w })
  }

  private async load(card: Card, tier: Tier, s: Slot, kind: number) {
    s.busy.add(tier)
    this.running[kind]++
    try {
      const bits = tier === FULL ? await this.shot(card) : await this.small(card, tier, s)
      if (this.dead) bits.close()
      else this.keep(card, s, tier, bits)
    } catch (e) {
      if (this.dead) return
      const times = (s.failed.get(tier)?.times ?? 0) + 1
      const wait = AGAIN[times - 1] ?? Infinity
      s.failed.set(tier, { times, until: performance.now() + wait })
      if (wait < Infinity) setTimeout(() => !this.dead && this.ready(), wait + 50)
      // One is enough to say why frames are empty.
      if (!this.told) console.warn(`No picture of ${card.id}:`, e)
      this.told = true
    }
    s.busy.delete(tier)
    this.running[kind]--
    if (!this.dead) this.ready()
  }

  private async fetch(path: string): Promise<Blob> {
    const r = await fetch(this.url(path))
    if (!r.ok) throw new Error(String(r.status))
    return r.blob()
  }

  private async small(card: Card, tier: Tier, s: Slot): Promise<ImageBitmap> {
    s.blob ??= await this.fetch(card.s.thumb)
    if (tier === 3 && s.w) return createImageBitmap(s.blob, 0, 0, s.w, high(card, s.w))
    const whole = await createImageBitmap(s.blob)
    s.w = whole.width
    try {
      if (tier === 3) return await createImageBitmap(whole, 0, 0, s.w, high(card, s.w))
      return await createImageBitmap(bake(card, whole, tier ? SIZES[tier - 1] : this.base))
    } finally {
      whole.close()
    }
  }

  private async shot(card: Card): Promise<ImageBitmap> {
    const blob = await this.whole(card.s.shot)
    const w = widthOf(await blob.slice(0, 32).arrayBuffer())
    // An unknown format is shown whole or not at all: a guess would cut it in the wrong place.
    if (!w) throw new Error(`neither PNG nor WebP: ${card.s.shot}`)
    this.density.set(card.s.device, w / card.s.size.w)
    return createImageBitmap(blob, 0, Math.round(((card.skip ?? 0) / card.pic.w) * w), w, high(card, w))
  }

  /** The pieces of one page come from one file, which is not read again for each. */
  private async whole(path: string): Promise<Blob> {
    const has = this.shots.get(path)
    if (has) return has
    const blob = this.fetch(path)
    this.shots.set(path, blob)
    if (this.shots.size > 6) this.shots.delete(this.shots.keys().next().value!)
    blob.catch(() => this.shots.delete(path))
    return blob
  }

  /** Reads no more of one screenshot than its size. */
  private async learn(card: Card) {
    const { device } = card.s
    this.asked.add(device)
    try {
      const r = await fetch(this.url(card.s.shot))
      const reader = r.ok && r.body?.getReader()
      const head = reader && (await reader.read()).value
      if (reader) void reader.cancel()
      const w = head && widthOf(head.slice(0, 32).buffer)
      if (w) this.density.set(device, w / card.s.size.w)
    } catch {
      // One pixel each is assumed until a screenshot was loaded.
    }
  }

  destroy() {
    this.dead = true
    for (const s of this.slots.values()) for (const b of s.bits.slice(1)) b?.close()
    this.slots.clear()
    this.shots.clear()
  }
}

/** A page in its whole height is another picture than its first window. */
const keyOf = (c: Card) => (c.h === CARD ? c.id : `${c.id} full`)

/** The rows a card shows of a picture this wide. What a short page does not have stays empty. */
const high = (card: Card, w: number) => Math.max(1, Math.round((card.pic.h / card.pic.w) * w))

/**
 * A card whose first window is `H` pixels high, by halves: scaling a phone's page to a tenth in one go leaves specks instead of text.
 * On canvas elements, because some WebKit builds have no OffscreenCanvas.
 */
function bake(card: Card, src: ImageBitmap, H: number): HTMLCanvasElement {
  const k = H / CARD
  const { r, b } = FRAME[card.kind]
  const W = Math.max(1, Math.round(card.w * k))
  const T = Math.max(1, Math.round(card.h * k))
  // The frame as whole pixels, or the picture in it would be smeared at its edges.
  const edge = b ? Math.max(1, Math.round(b * k)) : 0
  const [w, h] = [W - 2 * edge, T - 2 * edge]
  let from: { of: CanvasImageSource; w: number; h: number } = { of: src, w: src.width, h: Math.min(src.height, high(card, src.width)) }
  const filled = from.h / high(card, src.width)
  while (from.w / 2 >= w) {
    const half = sheet(Math.ceil(from.w / 2), Math.max(1, Math.round(from.h / 2)))
    half.g.drawImage(from.of, 0, 0, from.w, from.h, 0, 0, half.of.width, half.of.height)
    from = { of: half.of, w: half.of.width, h: half.of.height }
  }
  const { of, g } = sheet(W, T)
  if (edge) {
    g.fillStyle = BEZEL
    g.beginPath()
    g.roundRect(0, 0, W, T, r * k)
    g.fill()
  }
  g.beginPath()
  g.roundRect(edge, edge, w, h, Math.max(0, r * k - edge))
  g.clip()
  g.drawImage(from.of, 0, 0, from.w, from.h, edge, edge, w, Math.round(h * filled))
  return of
}

function sheet(w: number, h: number): { of: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const of = document.createElement('canvas')
  of.width = w
  of.height = h
  const g = of.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  return { of, g }
}
