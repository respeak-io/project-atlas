/**
 * What a machine can say about a screen: axe-core's WCAG 2.2 AA rules, plus the handful of things
 * axe leaves alone and people trip over (sideways scroll, text under 12 px).
 * Automated checks find roughly a third of real problems; the rest is what the pictures are for.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

/** @param {import('playwright').Page} page @returns {Promise<import('../format.mjs').Checks>} */
export async function audit(page) {
  // evaluate, not addScriptTag: a page's Content-Security-Policy refuses the tag.
  await page.evaluate(AXE)
  return page.evaluate(async () => {
    const res = await /** @type {any} */ (window).axe.run(document, {
      iframes: false,
      resultTypes: ['violations', 'incomplete'],
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      rules: { 'target-size': { enabled: true } },
    })
    const short = (/** @type {any} */ v) => ({
      id: v.id, impact: v.impact, help: v.help,
      tags: v.tags.filter((/** @type {string} */ t) => /^wcag\d{3,}|best/.test(t)),
      count: v.nodes.length,
      nodes: v.nodes.slice(0, 6).map((/** @type {any} */ n) => ({
        target: n.target.join(' '), // What stands in a field may be a password.
        html: n.html.replace(/(<input\b[^>]*?)\svalue=("[^"]*"|'[^']*'|[^\s>]+)/gi, '$1').slice(0, 220),
        why: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 260),
      })),
    })
    const shown = (/** @type {Element} */ el) => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })
    const path = (/** @type {Element} */ el) =>
      el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${[...el.classList].slice(0, 2).map((c) => `.${c}`).join('')}`
    const small = new Map()
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const s = (texts.currentNode.textContent ?? '').trim()
      const el = texts.currentNode.parentElement
      if (s.length < 2 || !el || el.closest('svg,script,style,[aria-hidden=true]') || !shown(el)) continue
      const px = Number.parseFloat(getComputedStyle(el).fontSize)
      if (px < 12) small.set(path(el), { px, text: s.slice(0, 40) })
    }
    const wide = document.documentElement
    return {
      violations: res.violations.map(short),
      unsure: res.incomplete.map((/** @type {any} */ v) => ({ id: v.id, count: v.nodes.length })),
      overflow: Math.max(0, wide.scrollWidth - wide.clientWidth),
      smallText: [...small].slice(0, 12).map(([at, v]) => ({ at, ...v })),
      headings: [...document.querySelectorAll('h1,h2,h3,h4')].filter(shown).slice(0, 40)
        .map((h) => `${h.tagName} ${(h.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)}`),
    }
  })
}
