/** Two atlases side by side: which screens changed, and by how much → `diff.json` in the later one. */
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from './browser.mjs'
import { differ } from './differ.mjs'
import { readAtlas } from './finish.mjs'
import { Problem } from './problem.mjs'
import { serve } from './serve.mjs'
import { judge } from './verdict.mjs'

/** Beside `diff.json`: the pictures of the commits in between that it names. */
export const STEPS = 'commits'

/** @param {string} before @param {string} after @param {Parameters<typeof judge>[2]} [o] @returns {Promise<import('./format.mjs').Diff>} */
export async function compare(before, after, o) {
  const { pairs, diff: tell } = judge(readAtlas(before), readAtlas(after), o)
  /** @type {Map<string, import('./verdict.mjs').Found>} */
  const found = new Map()
  // The browser first: when it is missing, an open server would keep the command from ending.
  const browser = await launch()
  const files = await serve({ '/before/': before, '/after/': after })
  try {
    await Promise.all(Array.from({ length: 6 }, async () => {
      const page = await browser.newPage()
      await page.goto(`${files.url}/after/none`).catch(() => {})
      for (let pair = pairs.shift(); pair; pair = pairs.shift()) {
        const [was, now] = pair
        const got = await page.evaluate(differ, [
          { url: `/before/${was.shot}`, width: was.size.w, varies: was.varies, parts: was.parts },
          { url: `/after/${now.shot}`, width: now.size.w, varies: now.varies, parts: now.parts },
        ])
        if (got.broken !== undefined) throw new Problem(`${now.id}: its picture in ${got.broken.startsWith('/before/') ? before : after} is missing or damaged. Capture it again.`)
        found.set(now.id, got)
      }
      await page.close()
    }))
  } finally {
    await browser.close()
    await files.close()
  }
  const diff = tell(found)
  writeFileSync(join(after, 'diff.json'), JSON.stringify(diff, null, 1))
  // They belong to the comparison that was there before.
  rmSync(join(after, STEPS), { recursive: true, force: true, maxRetries: 5 })
  return diff
}
