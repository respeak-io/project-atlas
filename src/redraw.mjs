/** Pictures of frozen pages: what `page.html` looks like, taken the way the screen's own picture was. */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { lowerBars } from './engine/settle.mjs'

/** Pages drawn at the same time. */
const LANES = 6

/**
 * @typedef {import('./format.mjs').Screen} Screen
 * @typedef {{ size: Screen['size'], window?: number, theme: Screen['theme'], locale: string, touch: boolean }} View
 * @typedef {{ url: string, view: View, scale: number, file: string }} Job  `file`: where the PNG goes. `scale`: pixels per CSS pixel
 */

/** What of a screen decides how its page is drawn. @param {Screen} s @param {{ touch: boolean } | undefined} device @returns {View} */
export const viewOf = (s, device) => ({ size: s.size, ...(s.window ? { window: s.window } : {}), theme: s.theme, locale: s.locale, touch: !!device?.touch })

/**
 * @param {import('playwright').Browser} browser @param {Job[]} jobs
 * @param {(job: Job, page: import('playwright').Page) => unknown} [each] once its picture is there
 */
export async function redraw(browser, jobs, each) {
  const queue = [...jobs]
  await Promise.all(Array.from({ length: Math.min(LANES, queue.length) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { url, view: { size, window: inner = size.h, theme, locale, touch }, scale, file } = job
      const ctx = await browser.newContext({
        viewport: { width: size.w, height: inner }, deviceScaleFactor: scale, isMobile: touch, hasTouch: touch, colorScheme: theme, locale, reducedMotion: 'reduce',
      })
      try {
        const page = await ctx.newPage()
        await page.goto(url)
        const scrolled = await page.evaluate(settled)
        if (!scrolled) await page.evaluate(lowerBars, size.h)
        mkdirSync(dirname(file), { recursive: true })
        await page.screenshot({ path: file, animations: 'disabled', ...(scrolled || inner === size.h ? {} : { fullPage: true, clip: { x: 0, y: 0, width: size.w, height: size.h } }) })
        await each?.(job, page)
      } finally {
        await ctx.close()
      }
    }
  }))
}

/** Runs in the page: fonts and pictures are there, and every panel stands where it stood. Says whether the page itself was scrolled. */
async function settled() {
  await document.fonts.ready
  await Promise.all([...document.images].map((i) => i.decode().catch(() => {})))
  for (const el of document.querySelectorAll('[data-atlas-scroll]')) {
    const [top, left] = (el.getAttribute('data-atlas-scroll') ?? '0,0').split(',').map(Number)
    el.scrollTo({ left, top, behavior: 'instant' })
  }
  return document.documentElement.hasAttribute('data-atlas-scroll')
}
