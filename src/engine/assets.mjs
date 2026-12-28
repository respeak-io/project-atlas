/** What a frozen page needs beside its markup: pictures, fonts and style sheets, named by content. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CSS_URL = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s"'()]+))\s*\)/g
const CSS_IMPORT = /@import\s+(?:"([^"]+)"|'([^']+)')/g
const TYPES = /** @type {const} */ ([
  ['svg', 'svg'], ['png', 'png'], ['jpeg', 'jpg'], ['jpg', 'jpg'], ['webp', 'webp'], ['avif', 'avif'], ['gif', 'gif'],
  ['x-icon', 'ico'], ['vnd.microsoft.icon', 'ico'], ['woff2', 'woff2'], ['woff', 'woff'], ['ttf', 'ttf'], ['truetype', 'ttf'], ['otf', 'otf'], ['opentype', 'otf'],
])
const FACT = /\(\s*((?:any-)?(?:hover|pointer)|prefers-(?:color-scheme|reduced-motion|contrast))\s*(?::\s*([\w-]+)\s*)?\)/g
/**
 * Media queries about the reader's machine, answered as the captured page answered them.
 * @param {string} css @param {Record<string, boolean>} facts
 */
export const settled = (css, facts) => css.replace(FACT, (all, name, value) => {
  const yes = facts[value ? `${name}:${value}` : name]
  return yes === undefined ? all : yes ? '(min-width:0)' : '(max-width:0)'
})
/** Drawn as nothing, asked of nobody. */
const NOTHING = 'data:,'
const sha = (/** @type {string | Buffer} */ v) => createHash('sha256').update(v).digest('hex').slice(0, 16)

/**
 * One for a whole run. A style sheet is written at the end, not per screen: most screens share it,
 * and only then is it known which of its files any of them needed.
 */
export class Assets {
  /** @type {Map<string, Promise<string | null>>} */
  #shared = new Map()
  /** @type {Map<string, Promise<string>>} */
  #texts = new Map()
  /** @type {Map<string, { text: string, names: Map<string, string | null>, inner: Map<string, string> }>} */
  #sheets = new Map()

  /** @param {string} dir */
  constructor(dir) {
    this.dir = dir
    mkdirSync(dir, { recursive: true })
  }

  /** @param {Buffer} buf @param {string} ext */
  keep(buf, ext) {
    const name = `${sha(buf)}.${ext}`
    if (!existsSync(join(this.dir, name))) writeFileSync(join(this.dir, name), buf)
    return name
  }

  /** @param {import('playwright').Page} page @param {string} abs @returns {Promise<string | null>} */
  async fetch(page, abs) {
    const hash = abs.indexOf('#')
    const got = await load(page, hash < 0 ? abs : abs.slice(0, hash))
    if (!got || /html|json/.test(got.type)) return null
    const ext = TYPES.find(([t]) => got.type.includes(t))?.[1] ?? /\.(svg|png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf)$/i.exec(new URL(abs).pathname)?.[1].toLowerCase()
    return ext ? this.keep(got.buf, ext) + (hash < 0 ? '' : abs.slice(hash)) : null
  }

  /**
   * Notes a style sheet and gets the files this page needs from it.
   * @param {import('playwright').Page} page
   * @param {{ href: string | null, base: string, text: string }} s
   * @param {{ idle: Set<string>, facts: Record<string, boolean> }} seen from freeze.mjs
   * @returns {Promise<string>} what `write()` answers for
   */
  async sheet(page, s, seen, depth = 0) {
    if (s.href && !this.#texts.has(s.href)) {
      const href = s.href
      this.#texts.set(href, load(page, href).then((r) => r?.buf.toString('utf8') ?? ''))
    }
    const text = settled(s.href ? /** @type {string} */ (await this.#texts.get(s.href)) : s.text, seen.facts)
    /** @type {Map<string, string>} */
    const inner = new Map()
    const imports = new Set([...text.matchAll(CSS_IMPORT)].map((m) => m[1] ?? m[2]))
    for (const m of text.matchAll(/@import\s+url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s"'()]+))/g)) imports.add(m[1] ?? m[2] ?? m[3])
    for (const raw of imports) {
      const href = resolve(raw, s.base)
      if (href && depth < 5) inner.set(raw, await this.sheet(page, { href, base: href, text: '' }, seen, depth + 1))
    }
    // The same text may import a sheet that reads differently in the dark.
    const key = sha([s.base, text, ...inner.values()].join('\n'))
    let sheet = this.#sheets.get(key)
    if (!sheet) this.#sheets.set(key, (sheet = { text, names: new Map(), inner }))
    const { names } = sheet
    const raws = new Set([...text.matchAll(CSS_URL)].map((m) => m[1] ?? m[2] ?? m[3]))
    await Promise.all([...raws].map(async (raw) => {
      if (!raw || raw.startsWith('#') || /^data:/i.test(raw) || imports.has(raw)) return
      const abs = resolve(raw, s.base)
      if (names.get(raw)) return
      if (!abs || seen.idle.has(abs)) return void names.set(raw, null)
      if (!this.#shared.has(abs)) this.#shared.set(abs, this.fetch(page, abs))
      const name = await this.#shared.get(abs)
      // Another screen may have got it while this one was asking.
      if (name || !names.has(raw)) names.set(raw, name ?? null)
    }))
    return key
  }

  /** Writes every sheet once. @returns {Map<string, string>} key → file */
  write() {
    /** @type {Map<string, string>} */
    const done = new Map()
    const one = (/** @type {string} */ key) => {
      const had = done.get(key)
      if (had) return had
      done.set(key, NOTHING)
      const s = this.#sheets.get(key)
      if (!s) return NOTHING
      const css = s.text
        .replace(CSS_IMPORT, (all, a, b) => (s.inner.has(a ?? b) ? `@import url("${one(/** @type {string} */ (s.inner.get(a ?? b)))}")` : all))
        .replace(CSS_URL, (all, a, b, c) => {
          const raw = a ?? b ?? c
          if (s.inner.has(raw)) return `url("${one(/** @type {string} */ (s.inner.get(raw)))}")`
          return s.names.has(raw) ? `url("${s.names.get(raw) ?? NOTHING}")` : all
        })
      const name = this.keep(Buffer.from(css), 'css')
      done.set(key, name)
      return name
    }
    for (const key of this.#sheets.keys()) one(key)
    return done
  }
}

const resolve = (/** @type {string} */ raw, /** @type {string} */ base) => {
  try {
    const u = new URL(raw, base)
    return /^(https?|blob):$/.test(u.protocol) ? u.href : null
  } catch {
    return null
  }
}

/** @param {import('playwright').Page} page @param {string} url @returns {Promise<{ type: string, buf: Buffer } | null>} */
async function load(page, url) {
  if (!url.startsWith('blob:')) {
    const r = await page.request.get(url, { timeout: 8000 }).catch(() => null)
    if (r?.ok()) return { type: r.headers()['content-type'] ?? '', buf: await r.body() }
  }
  // What only the page itself can see: a blob, or an answer the config made up.
  const got = await page.evaluate(async (u) => {
    const r = await fetch(u)
    if (!r.ok) return null
    const bytes = new Uint8Array(await r.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return { type: r.headers.get('content-type') ?? '', b64: btoa(s) }
  }, url).catch(() => null)
  return got && { type: got.type, buf: Buffer.from(got.b64, 'base64') }
}
