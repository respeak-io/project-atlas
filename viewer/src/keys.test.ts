import { describe, expect, it } from 'vitest'
import { isBrowsers, isForHost, type Press, stepOf } from './keys'

/** `ctrl+shift+k` */
const press = (text: string): Press => {
  const parts = text.split('+')
  const has = (name: string) => parts.slice(0, -1).includes(name)
  return { key: parts.at(-1)!, ctrlKey: has('ctrl'), metaKey: has('meta'), altKey: has('alt'), shiftKey: has('shift') }
}
const all = (list: string[], inField: boolean, mac = false) => list.filter((t) => isForHost(press(t), inField, mac))

describe('keys for the host', () => {
  it('are combinations and function keys, not a key alone', () => {
    const yes = ['ctrl+k', 'meta+k', 'ctrl+alt+ArrowLeft', 'alt+x', 'ctrl+Enter', 'ctrl+1', 'F5', 'shift+F6', 'ctrl+z', 'ctrl+shift+c']
    expect(all([...yes, 'k', 'shift+K', 'Enter', 'ArrowLeft', 'ctrl+Control', 'alt+Alt'], false)).toEqual(yes)
  })
  it('are never copying, or the way back inside the viewer', () => {
    expect(all(['ctrl+c', 'meta+a', 'alt+ArrowLeft', 'alt+ArrowRight'], false)).toEqual([])
  })
  it('leave a field to whoever types in it', () => {
    expect(all(['ctrl+v', 'ctrl+z', 'ctrl+shift+Z', 'ctrl+y', 'ctrl+shift+V', 'ctrl+Backspace', 'ctrl+ArrowLeft', 'alt+ArrowLeft', 'ctrl+k', 'F2'], true)).toEqual(['ctrl+k', 'F2'])
  })
  it('know that Option types a sign on a Mac', () => {
    expect(all(['alt+@', 'ctrl+e', 'meta+k'], true, true)).toEqual(['meta+k'])
    expect(all(['alt+x'], true, false)).toEqual(['alt+x'])
  })
})

it('hands the browser\'s Back and Forward over as such, but not a jump over a word', () => {
  const steps = (list: string[], inField = false, mac = false) => list.map((t) => stepOf(press(t), inField, mac))
  expect(steps(['alt+ArrowLeft', 'alt+ArrowRight', 'BrowserBack'])).toEqual(['BrowserBack', 'BrowserForward', 'BrowserBack'])
  expect(steps(['ArrowLeft', 'ctrl+alt+ArrowLeft', 'alt+shift+ArrowLeft', 'alt+ArrowUp'])).toEqual([null, null, null, null])
  expect(steps(['alt+ArrowLeft'], true)).toEqual([null])
  expect(steps(['alt+ArrowLeft'], false, true)).toEqual([null])
})

it('names what the browser would do at the same press, and leaves reloading to it', () => {
  expect(['ctrl+p', 'meta+f', 'ctrl+=', 'F3', 'alt+ ', 'ctrl+r', 'F5', 'ctrl+k', 'p'].filter((t) => isBrowsers(press(t)))).toEqual(['ctrl+p', 'meta+f', 'ctrl+=', 'F3', 'alt+ '])
})
