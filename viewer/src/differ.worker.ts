/** Compares two pictures beside the page, so that the page stays quick meanwhile. */
import { differ } from '../../src/differ.mjs'

addEventListener('message', async (e: MessageEvent<Parameters<typeof differ>[0]>) => {
  // Nothing to draw on: the page itself has a canvas.
  if (typeof OffscreenCanvas === 'undefined') return postMessage(null)
  postMessage(await differ(e.data).catch(() => ({ broken: '' })))
})
