/**
 * Runs INSIDE the page (`page.evaluate(freeze, …)`): turns what is on screen into plain markup that
 * draws the same picture without the app behind it. Self-contained, Playwright sends its source.
 *
 * The copy is changed, never the page: a journey goes on after its picture was taken.
 *
 * What only lives in properties is written into attributes (typed values, checks, scroll positions),
 * what only lives in the browser into styles (a modal dialog's top layer), and what markup cannot
 * carry (canvas, frame, video) becomes the picture the capture took of it, named in `data-atlas-pic`
 * as `<file> <width> <height> <own|seen>` (`own`: a frame's inside, without its border). Every file the markup shows is listed in `refs` and stands in the
 * markup as `<mark><index>-`; the caller puts the address of its own copy there.
 *
 * @param {{ fold: boolean }} o
 */
export function freeze({ fold }) {
  const mark = `atlasref${Math.random().toString(36).slice(2, 10)}-`
  /** @type {string[]} */
  const refs = []
  const ref = (/** @type {string} */ raw) => {
    let abs = ''
    try {
      abs = new URL(raw, document.baseURI).href
    } catch {
      return raw
    }
    if (!/^(https?|blob):/.test(abs)) return raw
    if (!refs.includes(abs)) refs.push(abs)
    return `${mark}${refs.indexOf(abs)}-`
  }
  const styled = (/** @type {string} */ css) =>
    css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]+))\s*\)/g, (all, a, b, c) => {
      const raw = a ?? b ?? c
      return !raw || raw.startsWith('#') || /^data:/i.test(raw) ? all : `url(${ref(raw)})`
    })

  // In a document of its own that loads nothing: here, an <img> asks for its address as soon as it is
  // written, attached or not, and the app's server would be asked for our marks.
  const aside = document.implementation.createHTMLDocument('')
  const body = /** @type {HTMLElement} */ (aside.importNode(document.body, true))
  // The two trees are alike until the first removal below, so a node's twin has its index.
  const live = [...document.body.querySelectorAll('*')]
  const copy = [...body.querySelectorAll('*')]
  live.forEach((/** @type {any} */ el, i) => {
    const to = /** @type {any} */ (copy[i])
    const tag = el.tagName
    if (tag === 'INPUT') {
      if (el.type === 'checkbox' || el.type === 'radio') to.toggleAttribute('checked', el.checked)
      else if (el.type === 'password' || el.type === 'hidden') to.removeAttribute('value')
      else if (el.type !== 'file') to.setAttribute('value', el.value)
    } else if (tag === 'TEXTAREA') to.textContent = el.value
    else if (tag === 'OPTION') to.toggleAttribute('selected', el.selected)
    // The frozen page shows the one picture the browser chose.
    else if (tag === 'IMG' && el.currentSrc) to.setAttribute('src', el.currentSrc)

    // A modal dialog or an open popover sits in the browser's top layer, which markup cannot say.
    const modal = tag === 'DIALOG' && el.matches(':modal')
    const pop = el.hasAttribute('popover') && el.matches(':popover-open')
    if (modal || pop) {
      const r = el.getBoundingClientRect()
      const veil = getComputedStyle(el, '::backdrop').backgroundColor
      to.removeAttribute('popover')
      to.setAttribute('data-atlas-open', '')
      const now = getComputedStyle(el)
      // Written for `:modal` or `:popover-open`, a rule finds nothing in the frozen page.
      for (const k of ['padding', 'gap', 'overflow', 'flex-flow', 'align-items', 'align-content', 'justify-content', 'justify-items', 'border', 'border-radius', 'background', 'color']) to.style.setProperty(k, now.getPropertyValue(k))
      if (/grid/.test(now.display)) for (const k of ['grid-template-columns', 'grid-auto-flow']) to.style.setProperty(k, now.getPropertyValue(k))
      to.style.cssText += `;display:${now.display};position:fixed;margin:0;inset:auto;box-sizing:border-box;max-width:none;max-height:none;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:2147483000;box-shadow:0 0 0 100vmax ${veil}`
    }
    // Its stand-in is an <img>: a rule written for `iframe` or `canvas` no longer finds it.
    if (el.hasAttribute('data-atlas-pic')) {
      const now = getComputedStyle(el)
      for (const k of 'position,top,left,margin,transform,transform-origin,border,border-radius,display,z-index'.split(','))
        to.style.setProperty(k, now.getPropertyValue(k))
    }
    if (el.scrollTop > 0 || el.scrollLeft > 0) to.setAttribute('data-atlas-scroll', `${el.scrollTop},${el.scrollLeft}`)
  })
  for (const el of body.querySelectorAll('[data-atlas-pic]')) {
    const img = aside.createElement('img')
    for (const at of el.attributes) if (['class', 'id', 'style'].includes(at.name)) img.setAttribute(at.name, at.value)
    const [name, w, h, how] = (el.getAttribute('data-atlas-pic') ?? '').split(' ')
    img.alt = /** @type {HTMLElement} */ (el).title || ''
    img.style.cssText += `;max-width:none;box-sizing:border-box;width:${w}px;height:${h}px;object-fit:cover;object-position:0 0`
    if (how === 'seen') img.style.cssText += ';border:0;padding:0'
    img.setAttribute('data-atlas-src', name)
    el.replaceWith(img)
  }

  for (const el of body.querySelectorAll('script,noscript,template,link,meta,base,style,picture > source')) el.remove()
  // A frame nobody could take a picture of would load the app again.
  for (const el of body.querySelectorAll('iframe,object,embed,audio,video,video > source,track'))
    for (const a of ['src', 'srcdoc', 'data', 'autoplay']) el.removeAttribute(a)
  const comments = []
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_COMMENT)
  while (walk.nextNode()) comments.push(/** @type {Comment} */ (walk.currentNode))
  for (const c of comments) c.remove()
  for (const el of [body, ...body.querySelectorAll('*')]) {
    for (const a of [...el.attributes])
      if (/^(on|hx-|data-hx-|srcset$|loading$|autofocus$|ping$)/i.test(a.name)) el.removeAttribute(a.name)
      // Without any address a link would lose its colour.
      else if (/^\s*javascript:/i.test(a.value)) el.setAttribute(a.name, '#')
    if (/^(img|image|use|feimage|input|video)$/i.test(el.tagName))
      for (const a of ['src', 'href', 'xlink:href', 'poster']) {
        const raw = el.getAttribute(a)
        if (raw && !raw.startsWith('#')) el.setAttribute(a, ref(raw))
      }
    const css = el.getAttribute('style')
    if (css?.includes('url(')) el.setAttribute('style', styled(css))
  }
  const attrs = (/** @type {Element} */ el) =>
    /** @type {[string, string][]} */ ([...el.attributes].filter((a) => !['class', 'lang', 'style'].includes(a.name) && !/^on/i.test(a.name)).map((a) => [a.name, a.value]))

  // Which files the style sheets need for what is on this page. A rule that names a file but finds no
  // element (one of an icon set's 500 flags), or a font that was never loaded, needs none.
  const [needed, idle] = [new Set(), new Set()]
  const faces = new Map()
  const face = (/** @type {string[]} */ ...v) => v.map((x) => x.replace(/["']/g, '').toLowerCase()).join('|')
  for (const f of document.fonts) faces.set(face(f.family, f.weight, f.style, f.unicodeRange), f.status)
  const finds = (/** @type {string} */ selector) => {
    if (selector.includes('&')) return true
    try {
      return document.querySelector(selector.replace(/::?(before|after)\b|::[\w-]+(\([^)]*\))?/g, '').replace(/(^|[\s>+~,(])(?=[,)]|$)/g, '$1*')) !== null
    } catch {
      return true
    }
  }
  const weigh = (/** @type {any} */ rules, /** @type {string} */ base) => {
    for (const r of rules) {
      if (r.styleSheet) {
        try {
          weigh(r.styleSheet.cssRules, r.styleSheet.href ?? base)
        } catch {
          // Another origin's: its files are all taken.
        }
        continue
      }
      const own = r.style?.cssText ?? ''
      if (own.includes('url(')) {
        const d = r.style
        const used = r.selectorText ? finds(r.selectorText)
          : faces.get(face(d.getPropertyValue('font-family'), d.getPropertyValue('font-weight') || 'normal', d.getPropertyValue('font-style') || 'normal', d.getPropertyValue('unicode-range') || 'U+0-10FFFF')) !== 'unloaded'
        for (const m of own.matchAll(/url\("([^"]*)"\)/g)) {
          if (/^(data:|#)/i.test(m[1])) continue
          try {
            ;(used ? needed : idle).add(new URL(m[1], base).href)
          } catch {
            // Not an address.
          }
        }
      }
      if (r.cssRules) weigh(r.cssRules, base)
    }
  }
  /** @type {{ href: string | null, base: string, text: string, media: string, named: boolean }[]} */
  const sheets = []
  for (const s of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    if (s.disabled) continue
    const base = s.href ?? document.baseURI
    /** @type {CSSRule[]} */
    let rules = []
    try {
      rules = [...s.cssRules]
      weigh(rules, base)
    } catch {
      // Another origin's sheet cannot be read here; it is fetched by its address.
    }
    // The source text where there is one, not `cssRules`: Chrome serialises a shorthand holding a
    // var() next to a longhand as an empty value, which quietly drops the declaration. A library
    // that inserts its rules leaves the element empty.
    const node = /** @type {HTMLElement | null} */ (s.ownerNode)
    const source = s.href ? '' : (node?.textContent ?? '').trim()
    const text = source || (s.href ? '' : rules.map((r) => r.cssText).join('\n'))
    if (!s.href && !text) continue
    const named = !!(s.href || node?.dataset?.viteDevId || node?.id)
    const last = sheets.at(-1)
    // Such libraries also add one element per rule; neighbours without a name become one sheet.
    if (!named && last && !last.named && last.media === s.media.mediaText && !/@(import|charset|namespace)/.test(text)) last.text += `\n${text}`
    else sheets.push({ href: s.href, base, text, media: s.media.mediaText, named })
  }

  const root = document.documentElement
  const html = attrs(root)
  if (fold && (scrollY > 0 || scrollX > 0)) html.push(['data-atlas-scroll', `${scrollY},${scrollX}`])
  let htmlStyle = root.getAttribute('style') ?? ''
  // What the reader's machine would otherwise decide: a dark desktop would darken a light picture,
  // and one with animations would wait for them on what they were meant to bring in.
  /** @type {Record<string, boolean>} */
  const facts = {}
  for (const [name, values] of Object.entries({
    'prefers-color-scheme': 'dark light', 'prefers-reduced-motion': 'reduce no-preference', 'prefers-contrast': 'more less custom no-preference',
    hover: 'hover none', 'any-hover': 'hover none', pointer: 'fine coarse none', 'any-pointer': 'fine coarse none',
  })) for (const v of ['', ...values.split(' ')]) facts[v ? `${name}:${v}` : name] = matchMedia(v ? `(${name}: ${v})` : `(${name})`).matches
  const schemes = `${getComputedStyle(root).colorScheme} ${document.querySelector('meta[name=color-scheme]')?.getAttribute('content') ?? ''}`
  if (/dark/.test(schemes)) htmlStyle += `;color-scheme:${facts['prefers-color-scheme:dark'] || !/light|normal/.test(schemes) ? 'dark' : 'light'}`
  return {
    title: document.title, facts, lang: root.lang || 'en', mark, refs, sheets,
    idle: /** @type {string[]} */ ([...idle].filter((u) => !needed.has(u))),
    html: { cls: root.className, style: styled(htmlStyle), attrs: html },
    body: { cls: document.body.className, style: styled(document.body.getAttribute('style') ?? ''), attrs: attrs(document.body) },
    markup: body.innerHTML,
  }
}
