/** Something the person at the keyboard can fix. The command line prints the message, no stack. */
export class Problem extends Error {}

/** What of a long message from Playwright says why. @param {string} text */
export function brief(text) {
  const [first = '', ...rest] = text.split('\n').map((l) => l.trim()).filter((l) => l && l !== 'Call log:')
  const why = rest.find((l) => /intercepts pointer events|element is not (visible|enabled|stable)|outside of the viewport/.test(l)) ?? rest.find((l) => /waiting for/.test(l)) ?? rest[0]
  return [first, why?.replace(/^- /, '')].filter(Boolean).join(' | ').slice(0, 400)
}
