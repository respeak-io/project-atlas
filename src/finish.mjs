/**
 * The last step of every capture: small pictures, edges, the check, `atlas.json`.
 * Whoever calls it has written `shot.png` and `page.html` and knows the rest of each screen.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { launch } from './browser.mjs'
import { buildEdges } from './engine/edges.mjs'
import { collectSpots } from './engine/spots.mjs'
import { FORMAT, problems } from './format.mjs'
import { Problem } from './problem.mjs'
import { serve } from './serve.mjs'
import { move, writeWhole } from './write.mjs'

/**
 * @param {string} out
 * @param {Omit<import('./format.mjs').Atlas, 'format' | 'edges'>} atlas
 * @param {{
 *   steps: Parameters<typeof buildEdges>[2], origins?: string[],
 *   spots?: Map<string, import('./format.mjs').Spot[]>,
 *   inner?: Map<string, number>, thumbs?: Set<string>, stage?: string, signal?: AbortSignal }} o
 *   `spots`: what the live page said; a screen without any is measured on its frozen page, in a
 *   window as tall as `inner` says. `thumbs`: only these need a new small picture (default all).
 *   `stage`: a folder inside `out` with the new files, laid out like the atlas. They move into place
 *   once everything holds together, `atlas.json` last; until then `out` is the earlier atlas, and
 *   until then `signal` throws.
 */
export async function finish(out, atlas, { steps, origins, spots = new Map(), inner = new Map(), thumbs, stage, signal }) {
  const at = (/** @type {string} */ rel) => (stage && existsSync(join(stage, rel)) ? '/stage/' : '/out/') + rel
  const put = (/** @type {string} */ rel, /** @type {string | Buffer} */ data) => {
    const file = join(stage ?? out, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeWhole(file, data)
  }
  /** @type {string[]} The other form of a picture an earlier capture left here. */
  const stale = []
  const browser = await launch()
  const files = await serve({ '/out/': out, ...(stage ? { '/stage/': stage } : {}) })
  const halt = () => void browser.close().catch(() => {})
  signal?.addEventListener('abort', halt)
  try {
    signal?.throwIfAborted()
    const queue = [...atlas.screens]
    await Promise.all(Array.from({ length: 8 }, async () => {
      const draw = await browser.newPage()
      await draw.goto(`${files.url}/atlas-none`).catch(() => {})
      for (let s = queue.shift(); s; s = queue.shift()) {
        if (!thumbs || thumbs.has(s.id)) {
          const { thumb, whole } = await draw.evaluate(shrink, { src: files.url + at(s.shot), width: Math.min(720, s.size.w), whole: !!stage && s.shot.endsWith('.png') })
          put(s.thumb, Buffer.from(thumb, 'base64'))
          if (stage && whole) {
            const png = s.shot
            s.shot = png.replace(/\.png$/, '.webp')
            put(s.shot, Buffer.from(whole, 'base64'))
            rmSync(join(stage, png))
            stale.push(join(out, png))
          } else if (stage) {
            stale.push(join(out, s.shot.replace(/\.png$/, '.webp')))
          }
        }
        if (spots.has(s.id)) continue
        const seen = s.page ? await measure(browser, files.url + at(s.page), atlas, s, inner.get(s.id)) : { spots: [], modal: false }
        spots.set(s.id, seen.spots)
        if (seen.modal) s.state = 'dialog'
      }
      await draw.close()
    }))
  } finally {
    signal?.removeEventListener('abort', halt)
    await browser.close()
    await files.close()
  }
  for (const [id, list] of spots) {
    const h = atlas.screens.find((s) => s.id === id)?.size.h ?? 0
    spots.set(id, list.filter((p) => p.y < h).map(({ like, ...p }) => ({ ...p, to: null })))
  }
  /** @type {import('./format.mjs').Atlas} */
  const done = { format: FORMAT, ...atlas, edges: buildEdges(atlas.screens, spots, steps, origins) }
  const wrong = problems(done)
  if (wrong.length) throw new Error(`the atlas does not hold together:\n${wrong.slice(0, 20).join('\n')}`)
  // From here on nothing waits, so a Ctrl+C is only seen here.
  await new Promise((r) => setImmediate(r))
  signal?.throwIfAborted()
  for (const s of done.screens) put(s.spots, JSON.stringify(spots.get(s.id)))
  if (stage)
    for (const f of readdirSync(stage, { recursive: true, withFileTypes: true })) {
      if (!f.isFile() || (f.parentPath === stage && f.name === 'pid')) continue
      const rel = join(f.parentPath, f.name).slice(stage.length + 1)
      mkdirSync(dirname(join(out, rel)), { recursive: true })
      move(join(stage, rel), join(out, rel))
    }
  writeWhole(join(out, 'atlas.json'), JSON.stringify(done, null, 1))
  for (const f of stale) rmSync(f, { force: true })
  return done
}

/** @param {import('playwright').Browser} browser @param {string} url @param {any} atlas @param {import('./format.mjs').Screen} s @param {number} [inner] */
async function measure(browser, url, atlas, s, inner) {
  const ctx = await browser.newContext({
    viewport: { width: s.size.w, height: inner ?? s.size.h },
    hasTouch: atlas.devices[s.device].touch,
    colorScheme: s.theme,
    reducedMotion: 'reduce',
  })
  try {
    const page = await ctx.newPage()
    await page.goto(url)
    await page.evaluate(() => document.fonts.ready.then(() => {}))
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('[data-atlas-scroll]')) {
        const [y, x] = (el.getAttribute('data-atlas-scroll') ?? '0,0').split(',').map(Number)
        el.scrollTo(x, y)
      }
    })
    const spots = /** @type {import('./format.mjs').Spot[]} */ (/** @type {unknown} */ (await page.evaluate(collectSpots, { height: s.size.h })))
    return { spots, modal: !!(await page.evaluate(() => /** @type {any} */ (window).__atlasModal)) }
  } finally {
    await ctx.close()
  }
}

/**
 * Runs in a page: a picture's address → a small WebP, and on request the whole one as WebP (a third of
 * the PNG), or null where WebP cannot hold it. Both base64.
 */
export async function shrink(/** @type {{ src: string, width: number, whole: boolean }} */ { src, width, whole }) {
  const img = await createImageBitmap(await (await fetch(src)).blob())
  // Halving first keeps small text from turning to noise.
  let from = /** @type {ImageBitmap | OffscreenCanvas} */ (img)
  let [w, h] = [img.width, img.height]
  const step = (/** @type {number} */ nw) => {
    const nh = Math.max(1, Math.round((h * nw) / w))
    const c = new OffscreenCanvas(nw, nh)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
    g.imageSmoothingQuality = 'high'
    g.drawImage(from, 0, 0, nw, nh)
    ;[from, w, h] = [c, nw, nh]
    return c
  }
  const text = async (/** @type {Blob} */ blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(s)
  }
  let full = null
  if (whole && Math.max(w, h) <= 16383) {
    // Chromium's WebP without loss is as large as the PNG.
    const blob = await step(w).convertToBlob({ type: 'image/webp', quality: 0.9 })
    if (blob.type === 'image/webp') full = await text(blob)
  }
  while (w > width * 2) step(Math.round(w / 2))
  return { thumb: await text(await step(width).convertToBlob({ type: 'image/webp', quality: 0.8 })), whole: full }
}

/** @param {string} out @returns {import('./format.mjs').Atlas} */
export function readAtlas(out) {
  let atlas
  try {
    atlas = JSON.parse(readFileSync(join(out, 'atlas.json'), 'utf8'))
  } catch (e) {
    throw new Problem(`${join(out, 'atlas.json')} cannot be read: ${/** @type {Error} */ (e).message}`)
  }
  const wrong = problems(atlas)
  if (wrong.length) throw new Problem(`${out}: ${wrong[0]}`)
  return atlas
}
