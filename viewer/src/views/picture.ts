/** One screen in its frame: its picture, at once and then sharp, or the page itself; and how far it is scrolled. */
import type { Ctx, Screen } from '../ctx'
import { h } from '../dom'
import { nothing } from '../controls'
import { still } from './live'

interface Pair { lo: HTMLImageElement; hi: HTMLImageElement; sharp: boolean; lost: Promise<boolean> }

/** More than the neighbours; the way back should be there too. */
const KEEP = 7

/** Pictures that are looked at soon, loaded and decoded, so that the next screen is there in the same frame. */
class Ahead {
  private pairs = new Map<string, Pair>()

  constructor(private ctx: Ctx) {}

  get(s: Screen): Pair {
    let p = this.pairs.get(s.id)
    if (!p) p = this.load(s)
    else this.pairs.delete(s.id)
    this.pairs.set(s.id, p)
    if (this.pairs.size > KEEP) this.pairs.delete(this.pairs.keys().next().value!)
    return p
  }

  private load(s: Screen): Pair {
    const img = (path: string, cls: string, alt: string) => h('img', { class: cls, src: this.ctx.url(path), alt, draggable: 'false', decoding: 'async' })
    const lo = img(s.thumb, 'pic-lo', '')
    const hi = img(s.shot, 'pic-hi', `Screenshot of ${s.title}`)
    const no = (x: HTMLImageElement) => x.decode().then(() => false, () => true)
    const first = no(lo)
    const pair: Pair = {
      lo, hi, sharp: false,
      lost: no(hi).then(async (gone) => {
        pair.sharp = !gone
        hi.classList.toggle('is-in', !gone)
        return gone && (await first)
      }),
    }
    return pair
  }
}

/** A page wider than its frame is pulled about: its bars are hidden. Touch does that by itself. */
function pulled(win: HTMLElement) {
  let from: { x: number; y: number; left: number; top: number } | null = null
  win.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && e.pointerType === 'mouse' && win.classList.contains('is-wide')) from = { x: e.clientX, y: e.clientY, left: win.scrollLeft, top: win.scrollTop }
  })
  win.addEventListener('pointermove', (e) => {
    if (!from) return
    const [x, y] = [e.clientX - from.x, e.clientY - from.y]
    if (!win.classList.contains('is-dragged')) {
      if (Math.hypot(x, y) < 5) return
      // Only now: with it a click would no longer reach the door.
      win.setPointerCapture(e.pointerId)
      win.classList.add('is-dragged')
    }
    win.scrollTo(from.left - x, from.top - y)
  })
  const end = () => {
    from = null
    win.classList.remove('is-dragged')
  }
  win.addEventListener('pointerup', end)
  win.addEventListener('pointercancel', end)
}

export interface Shown {
  el: HTMLElement
  /** What scrolls. */
  win: HTMLElement
  /** The whole page, as large as it is shown. */
  page: HTMLElement
  show(s: Screen, live: boolean): void
  size(k: number): void
  ahead(s: Screen): void
}

export function shownPicture(ctx: Ctx, onLost: () => void): Shown {
  const cache = new Ahead(ctx)
  const page = h('div', { class: 'pic-page' })
  const cut = h('p', { class: 'pic-cut' })
  const win = h('div', { class: 'pic-win', tabindex: '0', role: 'region' }, page, cut)
  const el = h('div', { class: 'pic' }, win)
  pulled(win)
  let now: Screen | null = null
  let turn = 0
  let k = 1

  const wrong = (title: string, text: string) => page.replaceChildren(nothing({ icon: 'triangleAlert', title, text, wrong: true }))

  function frozen(s: Screen, path: string, mine: number) {
    const place = h('div', { class: 'pic-live skel' })
    page.replaceChildren(place)
    fetch(ctx.url(path)).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))).then((text) => {
      if (mine !== turn) return
      // `sandbox=""` takes scripts, forms and the origin away; `still` does the rest.
      place.append(h('iframe', { sandbox: '', referrerpolicy: 'no-referrer', title: `The page of ${s.title}`, style: { 'color-scheme': s.theme }, srcdoc: still(text, ctx.url(path), ctx.base) }))
      place.classList.remove('skel')
      size()
    }).catch(() => mine === turn && wrong('The page could not be loaded', 'The capture may have left it out. Its picture is still there.'))
  }

  function size() {
    if (!now) return
    const { w, h: long } = now.size
    win.classList.toggle('is-wide', w * k > win.clientWidth + 1)
    page.style.width = `${w * k}px`
    page.style.height = el.classList.contains('is-live') ? '100%' : `${long * k}px`
    page.style.setProperty('--k', String(k))
    // The page scrolls by itself, in a window as high as the one it was captured in or the one there is.
    const frame = page.querySelector('iframe')
    if (frame) Object.assign(frame.style, { width: `${w}px`, height: `${win.clientHeight / k}px`, transform: `scale(${k})` })
  }

  return {
    el, win, page,
    show(s, live) {
      const mine = ++turn
      now = s
      el.className = `pic is-${ctx.kind(s.device)}${live ? ' is-live' : ''}`
      win.setAttribute('aria-label', s.title)
      cut.textContent = `The picture ends here at ${s.size.h} px, the page goes on.`
      cut.hidden = live || !s.clipped
      if (live && s.page) return frozen(s, s.page, mine)
      const { lo, hi, lost } = cache.get(s)
      page.replaceChildren(lo, hi)
      void lost.then((gone) => {
        if (!gone || mine !== turn) return
        wrong('This picture could not be loaded', 'The file is missing or damaged. Capture the screen again.')
        el.classList.add('is-lost')
        onLost()
      })
    },
    size(to) {
      k = to
      size()
    },
    ahead: (s) => void cache.get(s),
  }
}
