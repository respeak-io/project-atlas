/** The app this viewer is shown in: `?host=1` in a frame, and messages with `atlas: 1` both ways. The list is in docs/viewer.md. */
import type { Ctx } from './ctx'
import { VIEWS } from './address'
import { countOf, VIEW } from './bar'
import { isBrowsers, isForHost, stepOf } from './keys'
import { heard, type Heard } from './messages'
import { ownTheme, type Theme, wear } from './theme'

const query = new URLSearchParams(location.search)
export const hosted = query.get('host') === '1'
const host = hosted && parent !== window ? parent : null

/** How long the first paint waits for the host's colours. */
const PATIENCE = 1500

/** Any origin: the viewer cannot know which app it is in, and what it says is only about the atlas. */
const tell = (type: string, more: object = {}) => host?.postMessage({ atlas: 1, type, ...more }, '*')

const hear = (fn: (m: Heard) => void) =>
  addEventListener('message', (e) => {
    const m = host && e.source === host ? heard(e.data, (property, value) => CSS.supports(property, value)) : null
    if (m) fn(m)
  })

/** Before anything is painted. Resolves as soon as the colours are known. */
export function joinHost(): Promise<void> {
  if (hosted) document.documentElement.classList.add('is-hosted')
  if (!host) {
    ownTheme(query.get('theme'))
    return Promise.resolve()
  }
  // The mouse's Back and Forward. Every phase is cancelled, or the web view goes a step by itself.
  for (const type of ['mousedown', 'mouseup', 'auxclick'] as const)
    addEventListener(type, (e) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      e.stopPropagation()
      if (type === 'mouseup') step(e.button === 3 ? 'BrowserBack' : 'BrowserForward')
    }, true)
  // A press in here is none in the host's page, whose menus wait for one.
  addEventListener('pointerdown', () => tell('press'), true)
  return new Promise((done) => {
    let dressed = false
    hear((m) => {
      if (m.type !== 'look') return
      dressed = true
      wear(m.theme as Theme, m.tokens)
      done()
    })
    tell('listening')
    setTimeout(() => {
      if (!dressed) ownTheme(query.get('theme'))
      done()
    }, PATIENCE)
  })
}

const step = (key: 'BrowserBack' | 'BrowserForward') => tell('key', { key, code: key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })

/** What only the host can do. `add`: put pages nobody captured, linked from `screen`, into the atlas. */
export type Wish = { what: 'compare' } | { what: 'add'; screen: string; pages: string[] }

/** False without a host: then there is nobody to ask. */
export function askHost(wish: Wish): boolean {
  tell('ask', wish)
  return !!host
}

/** The atlas is on the screen. */
export function meetHost(ctx: Ctx) {
  if (!host) return
  hear((m) => {
    if (m.type === 'go') location.hash = m.hash
    else if (m.type === 'do') ctx.find()
    else if (m.type === 'set') {
      const known = m.device === null || ctx.devices.some((d) => d.id === m.device)
      ctx.go({ ...(m.view && { view: m.view }), ...(known && { device: m.device }) })
    }
  })
  const { product, capturedAt, commit, branch } = ctx.atlas
  tell('ready', { product, capturedAt, commit, branch })

  let was = ''
  const state = () => {
    const { compared } = ctx
    const now = {
      view: ctx.state.view, device: ctx.state.device,
      views: VIEWS.map((id) => ({ id, name: VIEW[id].name, count: countOf(ctx, id) })),
      devices: ctx.devices.map(({ id, label, kind }) => ({ id, label, kind })),
      comparing: compared?.running ? { done: compared.done, total: compared.total } : null,
    }
    const text = JSON.stringify(now)
    if (text !== was) tell('state', now)
    was = text
  }
  let said = ''
  const hash = () => {
    if (location.hash === said) return
    said = location.hash
    tell('hash', { hash: said })
  }
  state()
  if (location.hash) hash()
  ctx.onAddress(() => {
    state()
    hash()
  })
  ctx.compared?.onChange(state)
}

/** An Escape that closed something here: the next one, pressed a moment too often, was meant for here as well. */
let closed = -Infinity
const TOO_SOON = 800
// Whether it closed something is known after everyone has seen it, so the next one looks back.
let last: KeyboardEvent | null = null
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (last?.defaultPrevented) closed = last.timeStamp
  last = e
}, true)

const mac = /Mac|iPhone|iPad/.test(navigator.platform)

/** A key press nobody in here had a use for. Has to be the last to see it, see main.ts. */
export function passKey(e: KeyboardEvent) {
  if (!host || e.defaultPrevented || e.isComposing || e.repeat || e.getModifierState('AltGraph')) return
  const inField = e.target instanceof Element && e.target.matches('input:not([type=checkbox], [type=range]), textarea')
  const way = stepOf(e, inField, mac)
  if (way) {
    e.preventDefault()
    return step(way)
  }
  // Whoever closes something with Escape says so with `preventDefault`.
  if (e.key === 'Escape' ? e.timeStamp - closed < TOO_SOON : !isForHost(e, inField, mac)) return
  if (isBrowsers(e)) e.preventDefault()
  const { key, code, ctrlKey, metaKey, altKey, shiftKey } = e
  tell('key', { key, code, ctrlKey, metaKey, altKey, shiftKey })
}
