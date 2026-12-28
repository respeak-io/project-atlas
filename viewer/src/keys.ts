/** Which key presses belong to the app around the viewer. No DOM. */

export interface Press {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

const ALONE = new Set(['Control', 'Meta', 'Alt', 'AltGraph', 'Shift', 'CapsLock', 'Dead', 'Process', 'Unidentified'])
const MOVES = /^(Arrow.+|Home|End|Backspace|Delete|Insert)$/

/** Whether a press the viewer left alone is a shortcut of the host, and neither text nor a way to edit it. */
export function isForHost(e: Press, inField: boolean, mac: boolean): boolean {
  if (ALONE.has(e.key)) return false
  if (/^F\d+$/.test(e.key)) return true
  const main = e.ctrlKey || e.metaKey
  if (!main && !e.altKey) return false
  // The browser's own Back and Forward, see `stepOf`.
  if (!main && !e.shiftKey && /^Arrow(Left|Right)$/.test(e.key) && !inField) return false
  const letter = e.key.toLowerCase()
  if (main && !e.altKey && 'cxva'.includes(letter) && (inField || !e.shiftKey)) return false
  if (!inField) return true
  if (main && !e.altKey && 'zy'.includes(letter)) return false
  // Option types signs on a Mac, and Control moves the cursor there.
  if (mac && !e.metaKey && e.key.length === 1) return false
  return !MOVES.test(e.key)
}

/** The browser's own Back and Forward as a key, for the host: only it knows what came before the viewer. */
export function stepOf(e: Press, inField: boolean, mac: boolean): 'BrowserBack' | 'BrowserForward' | null {
  if (e.key === 'BrowserBack' || e.key === 'BrowserForward') return e.key
  if (mac || inField || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null
  return e.key === 'ArrowLeft' ? 'BrowserBack' : e.key === 'ArrowRight' ? 'BrowserForward' : null
}

/** What a web view does by itself at the same press: it prints, searches the page, zooms it, or presses the button that has the focus. */
export const isBrowsers = (e: Press) => e.key === ' ' || e.key === 'F3' || e.key === 'F7' || ((e.ctrlKey || e.metaKey) && /^[-+=0[\]dfghjopstu]$/i.test(e.key))
