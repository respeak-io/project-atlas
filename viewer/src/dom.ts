/** `h('button', { class: 'x', onclick }, 'Text')`. Text is always text, never markup. */
export type Child = Node | string | null | undefined | false
export type Props = Record<string, unknown>

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  put(el, props, children)
  return el
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  put(el, props, children)
  return el
}

function put(el: Element, props: Props, children: Child[]) {
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener)
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v as object)) (el as HTMLElement).style.setProperty(p, String(x))
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of children) if (c) el.append(c)
}
