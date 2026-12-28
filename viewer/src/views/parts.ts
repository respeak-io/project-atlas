/** Small pieces the open screen, the stories and the changes share. */
import './parts.css'
import type { Ctx, Screen, Seen } from '../ctx'
import { h } from '../dom'
import { smallPicture } from './small'

/** The part of a screen a device shows at once, or all of it when it is shorter. In CSS pixels. */
export function windowOf(ctx: Ctx, s: Screen): { w: number; h: number } {
  const d = ctx.atlas.devices[s.device]
  return { w: s.size.w, h: d ? Math.min(s.size.h, Math.round((d.height * s.size.w) / d.width)) : s.size.h }
}

/** Where something is seen, in pixels of the layer (or the stage, which is as large) it is in. */
export function within(layer: Element, x: Element, rim = 0): Seen {
  const [o, r] = [layer.getBoundingClientRect(), x.getBoundingClientRect()]
  return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height, round: parseFloat(getComputedStyle(x).borderTopLeftRadius) || 0, rim }
}

/** A small picture: what the device shows first, or from `top` on. */
export function thumb(ctx: Ctx, s: Screen, src = ctx.url(s.thumb), top = 0): HTMLElement {
  const win = windowOf(ctx, s)
  if (src === ctx.url(s.thumb) && !top) return h('span', { class: 'vp-thumb', style: { 'aspect-ratio': `${win.w} / ${win.h}` } }, smallPicture(ctx, s))
  const rest = s.size.h - win.h
  return h('span', { class: 'vp-thumb', style: { 'aspect-ratio': `${win.w} / ${win.h}` } },
    h('img', { src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false', style: { 'object-position': `0 ${rest > 0 ? (top / rest) * 100 : 0}%` } }))
}

/** The same of the page in its whole height. */
export const longThumb = (ctx: Ctx, s: Screen): HTMLElement =>
  h('span', { class: 'vp-thumb', style: { 'aspect-ratio': `${s.size.w} / ${s.size.h}` } }, smallPicture(ctx, s, true))

/** The whole picture: the small one at once, the full one over it when it has arrived. */
export function picture(small: string, full: string, alt: string, loading: 'eager' | 'lazy' = 'eager') {
  const shot = h('img', { class: 'vp-shot', alt, loading, decoding: 'async', draggable: 'false', src: full })
  const el = h('span', { class: 'vp-pic' }, h('img', { src: small, alt: '', loading, decoding: 'async', draggable: 'false' }), shot)
  const ready = new Promise<HTMLImageElement | null>((done) => {
    shot.addEventListener('load', () => (el.classList.add('is-in'), done(shot)), { once: true })
    shot.addEventListener('error', () => (shot.remove(), done(null)), { once: true })
  })
  return { el, ready }
}

/** Closed until somebody asks; `build` runs on the first opening. */
export function fold(name: string, build: () => (Node | string)[], open = false): HTMLDetailsElement {
  const body = h('div', { class: 'vp-fold-body' })
  const el = h('details', { class: 'vp-fold', open }, h('summary', {}, name), body)
  const fill = () => el.open && !body.childNodes.length && body.append(...build())
  el.addEventListener('toggle', fill)
  fill()
  return el
}

export const deviceName = (ctx: Ctx, d: string) => ctx.atlas.devices[d]?.label ?? d
export const areaName = (ctx: Ctx, id: string) => ctx.atlas.areas.find((a) => a.id === id)?.name ?? id
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Whether a key press belongs to the view: not to a field, a slider or a shortcut of the browser. */
export const freeKey = (e: KeyboardEvent) =>
  !e.ctrlKey && !e.metaKey && !e.altKey && !e.defaultPrevented &&
  !(e.target instanceof Element && e.target.closest('input:not([type=checkbox]), select, textarea, [role=slider]'))

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // No clipboard outside a secure page, such as an atlas opened over plain http.
    const box = h('textarea', { style: { position: 'fixed', opacity: 0 } })
    box.value = text
    const was = document.activeElement
    document.body.append(box)
    box.select()
    const ok = document.execCommand('copy')
    box.remove()
    if (was instanceof HTMLElement) was.focus()
    return ok
  }
}
