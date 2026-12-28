/** Where two pictures differ, worked out in strips so that the page stays alive meanwhile. */
import type { Rect } from '../ctx'
import { bands, framesOf, markCells, widen } from './logic'

export interface Marks {
  cols: number
  rows: number
  /** 1 where something differs, with a little room around it. */
  cells: Uint8Array
  /** Parts of the page with a change in them, as shares of its height. */
  bands: [number, number][]
  /** The same places as frames, in shares of the picture. */
  frames: Rect[]
}

/** In pixels of the halved picture, the size `atlas compare` measures at. */
const CELL = 8
const STRIP = 512

interface How {
  /** How wide each screen is in CSS pixels, as the two captures may differ in sharpness. */
  css: [number, number]
  /** What does not count, in CSS pixels. */
  varies: readonly Rect[]
  /** Nobody waits for the answer any more. */
  off: () => boolean
  notice?: number
}

/** The places `differ` of src/differ.mjs counts, pixel for pixel. Null when it was called off, or when the browser
    will not let the pictures be read. A canvas element, not an OffscreenCanvas: some WebKit builds have none. */
export async function mark(a: HTMLImageElement, b: HTMLImageElement, { css, varies, off, notice }: How): Promise<Marks | null> {
  const ratios = [a.naturalWidth / css[0], b.naturalWidth / css[1]]
  const scale = Math.min(...ratios) / 2
  const half = [a, b].map((img, i) => [Math.floor((img.naturalWidth * scale) / ratios[i]), Math.floor((img.naturalHeight * scale) / ratios[i])])
  const w = Math.max(half[0][0], half[1][0])
  const h = Math.max(half[0][1], half[1][1])
  if (!w || !h) return null
  const cols = Math.ceil(w / CELL)
  const rows = Math.ceil(h / CELL)
  const cells = new Uint8Array(cols * rows)
  try {
    const pens = [a, b].map(() => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = STRIP
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.imageSmoothingQuality = 'high'
      return g
    })
    for (let top = 0; top < h; top += STRIP) {
      const high = Math.min(STRIP, h - top)
      const [p, q] = [a, b].map((img, i) => {
        pens[i].clearRect(0, 0, w, STRIP)
        pens[i].drawImage(img, 0, -top, half[i][0], half[i][1])
        return pens[i].getImageData(0, 0, w, high).data
      })
      for (const r of varies) alike(p, q, w, scale, top, r)
      markCells(p, q, w, top, CELL, cells, cols, notice)
      await new Promise((r) => setTimeout(r))
      if (off()) return null
    }
  } catch {
    return null
  }
  const wide = widen(cells, cols)
  return { cols, rows, cells: wide, frames: framesOf(wide, cols), bands: bands(cells, cols, 5).map(([x, y]) => [x / rows, y / rows]) }
}

/** Under a box the two are made the same, also where it covers a part of a pixel only. */
function alike(p: Uint8ClampedArray, q: Uint8ClampedArray, w: number, scale: number, top: number, r: Rect) {
  const [left, right] = [Math.max(0, Math.floor(r.x * scale)), Math.min(w, Math.ceil((r.x + r.w) * scale))]
  const end = Math.min(p.length / 4 / w, Math.ceil((r.y + r.h) * scale) - top)
  if (right <= left) return
  for (let y = Math.max(0, Math.floor(r.y * scale) - top); y < end; y++) q.set(p.subarray((y * w + left) * 4, (y * w + right) * 4), (y * w + left) * 4)
}
