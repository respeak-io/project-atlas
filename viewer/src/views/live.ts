/** A frozen page made harmless for a sandboxed frame: nothing in it leads away or calls elsewhere. */

const HTML = 'http://www.w3.org/1999/xhtml'
const MATH = 'http://www.w3.org/1998/Math/MathML'

/** `page` and `base` are whole addresses: of the page itself, and of the atlas it belongs to. */
export function still(text: string, page: string, base: string): string {
  const doc = new DOMParser().parseFromString(text, 'text/html')
  for (const el of doc.querySelectorAll('base, iframe, frame, object, embed, meta[http-equiv]')) el.remove()
  for (const el of doc.querySelectorAll('[target], [ping]')) for (const name of ['target', 'ping']) el.removeAttribute(name)
  // The sandbox allows no new window, so `target=_blank` below makes every HTML link dead and leaves
  // it looking like one. Links in SVG and MathML take the frame along all the same.
  for (const el of doc.querySelectorAll('*')) {
    if (el.namespaceURI === HTML) continue
    if (el.localName === 'a' || el.namespaceURI === MATH) for (const name of ['href', 'xlink:href']) el.removeAttribute(name)
    else if (/href/i.test(el.getAttribute('attributeName') ?? '')) el.remove()
  }
  const at = doc.createElement('base')
  at.href = page
  at.target = '_blank'
  const own = base.replace(/[;,\s]/g, encodeURIComponent)
  const rules = doc.createElement('meta')
  rules.httpEquiv = 'Content-Security-Policy'
  // Its bar would take its width from the page, which was captured without one.
  const bare = doc.createElement('style')
  bare.textContent = 'html{scrollbar-width:none!important}html::-webkit-scrollbar{display:none!important}'
  rules.content = `default-src 'none'; style-src 'unsafe-inline' ${own}; font-src ${own} data:; img-src ${own} data:; media-src ${own} data:`
  doc.head.prepend(rules, at, bare)
  return `<!doctype html>${doc.documentElement.outerHTML}`
}
