/** Chromium of the Playwright this package came with, or a message that says how to get it. */
import { chromium } from 'playwright'
import { Problem } from './problem.mjs'

/** Ctrl+C is the command's own business. @param {import('playwright').LaunchOptions} [o] */
export const launch = (o) => chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, ...o }).catch((e) => {
  const said = String(e)
  if (/Executable doesn't exist/.test(said)) throw new Problem('The browser for this version of Playwright is not on this machine yet. Get it with: npx atlas install')
  const lib = /error while loading shared libraries: ([^:\s]+)|Host system is missing dependencies/.exec(said)
  if (lib) throw new Problem(`The browser needs system packages this machine lacks${lib[1] ? ` (${lib[1]})` : ''}. Get them with: npx atlas install --with-deps`)
  throw e
})
