/** The map cuts a screenshot by the width in its header; a wrong one leaves the blown-up thumbnail. */
import { chromium } from 'playwright'
import { expect, test } from 'vitest'
import { widthOf } from '../viewer/src/map/width.ts'

test('reads the width of the pictures a browser writes', async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  /** @param {string} type @param {number} quality @param {boolean} clear */
  const head = async (type, quality, clear) => new Uint8Array(await page.evaluate(async ([type, quality, clear]) => {
    const c = new OffscreenCanvas(2880, 40)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d'))
    g.fillStyle = clear ? 'rgb(9 9 9 / 0.5)' : 'navy'
    g.fillRect(0, 0, clear ? 90 : 2880, 40)
    return [...new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer())].slice(0, 32)
  }, /** @type {const} */ ([type, quality, clear]))).buffer
  expect(widthOf(await head('image/png', 1, false))).toBe(2880)
  for (const quality of [0.9, 1]) for (const clear of [false, true]) expect(widthOf(await head('image/webp', quality, clear))).toBe(2880)
  expect(widthOf(await head('image/jpeg', 0.9, false))).toBe(null)
  expect(widthOf(new ArrayBuffer(8))).toBe(null)
  await browser.close()
})
