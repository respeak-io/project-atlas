/** Where the doors lead: spots and walked steps → one edge per pair of screens. */

const clean = (/** @type {string} */ p) => p.replace(/\/+$/, '') || '/'
const idLike = (/** @type {string} */ seg) => /^\d+$/.test(seg) || (/\d/.test(seg) && seg.length >= 8) || /^[0-9a-f-]{16,}$/i.test(seg)
/** One random id in fifty has no digit in it. Beside another of its length it is still seen as one. */
const kin = (/** @type {string} */ a, /** @type {string} */ b) =>
  a === b || (idLike(a) && idLike(b)) || (a.length >= 10 && a.length === b.length && (idLike(a) || idLike(b)) && /^\w+$/.test(a + b))
const parts = (/** @type {string} */ p) => clean(p).split('/')
const akin = (/** @type {string} */ a, /** @type {string} */ b) => {
  const [x, y] = [parts(a), parts(b)]
  return x.length === y.length && x.every((s, i) => kin(s, y[i]))
}

/** The part of an address that names a screen. Some apps keep theirs behind the hash. */
const place = (/** @type {URL} */ u) => clean(u.pathname) + (/^#!?\//.test(u.hash) ? `#${clean(u.hash.replace(/^#!?|\?.*$/g, ''))}` : '')
const query = (/** @type {URL} */ u) => u.search + (/^#!?\/.*?(\?.*)$/.exec(u.hash)?.[1] ?? '')
const HERE = 'http://atlas.invalid'

const placeOf = (/** @type {string} */ path) => place(new URL(path, HERE))

/** Are two addresses the same, but for the record they show? @param {string} a @param {string} b */
export const alike = (a, b) => akin(placeOf(a), placeOf(b))

/**
 * Finds the screen an address belongs to, among those of one device. `like`: the address is not
 * quite that screen's, it differs in the record it shows or in its query.
 * @param {import('../format.mjs').Screen[]} screens
 * @param {string[]} origins the app's own addresses; a link elsewhere leads nowhere
 */
export function resolver(screens, origins = []) {
  const own = new Set([HERE, ...origins.map((o) => new URL(o).origin)])
  const read = (/** @type {string} */ path, /** @type {string} */ base) => {
    try {
      const u = new URL(path, new URL(base, HERE))
      return own.has(u.origin) ? u : null
    } catch {
      return null
    }
  }
  /** @typedef {{ s: import('../format.mjs').Screen, u: URL }} Hit */
  /** @type {Map<string, Hit[]>} */
  const exact = new Map()
  /** @type {Map<string, Hit[]>} */
  const loose = new Map()
  for (const s of screens) {
    const u = read(s.path, '/')
    if (!u) continue
    for (const [map, key] of /** @type {const} */ ([[exact, place(u)], [loose, parts(place(u)).length]])) {
      const k = `${s.device} ${key}`
      map.set(k, [...(map.get(k) ?? []), { s, u }])
    }
  }
  /** @returns {{ to: string, like: boolean } | null} */
  return (/** @type {import('../format.mjs').Screen} */ from, /** @type {string | null} */ href) => {
    if (!href || /^(#(?!!?\/)|mailto:|tel:|javascript:|blob:|data:)/i.test(href.trim())) return null
    const u = read(href, from.path)
    if (!u) return null
    const here = read(from.path, '/')
    let hits = exact.get(`${from.device} ${place(u)}`)
    if (here && place(here) === place(u)) {
      if (query(here) === query(u)) return { to: from.id, like: false }
      // The page it stands on, sorted or turned over: another state, not a way to this one.
      hits = hits?.filter((h) => query(h.u) === query(u))
      if (!hits?.length) return null
    }
    // An address that was only photographed with a dialog over it: rather another record's plain page.
    if (!query(u) && hits?.every((h) => h.s.state === 'dialog')) hits = undefined
    hits ??= loose.get(`${from.device} ${parts(place(u)).length}`)?.filter((h) => akin(place(h.u), place(u)))
    if (!hits?.length) return null
    // Several screens may share an address. The one asked for has the same query, is the same
    // person's, has no dialog open, and is the first the capture saw there with nothing pressed yet.
    const score = (/** @type {Hit} */ h) =>
      (query(h.u) === query(u) ? 16 : 0) + (h.s.actor === from.actor ? 8 : 0) + (h.s.state === 'dialog' ? 0 : 4) +
      (h.s.theme === from.theme ? 2 : 0) + (h.s.state ? 0 : 1)
    const best = hits.reduce((a, b) => (score(b) > score(a) ? b : a))
    if (best.s === from) return null
    return { to: best.s.id, like: place(best.u) !== place(u) || query(best.u) !== query(u) }
  }
}

/**
 * @param {import('../format.mjs').Screen[]} screens
 * @param {Map<string, import('../format.mjs').Spot[]>} spots by screen; `to` and `like` are filled in here
 * @param {{ from: string, to: string, label?: string | null, rect?: import('../format.mjs').Rect | null }[]} steps
 * @param {string[]} [origins]
 * @returns {import('../format.mjs').Edge[]}
 */
export function buildEdges(screens, spots, steps, origins = []) {
  const byId = new Map(screens.map((s) => [s.id, s]))
  const find = resolver(screens, origins)
  /** @type {Map<string, import('../format.mjs').Edge>} */
  const edges = new Map()
  const edge = (/** @type {string} */ from, /** @type {string} */ to) => {
    const k = `${from} ${to}`
    let e = edges.get(k)
    if (!e) edges.set(k, (e = { from, to, via: null, step: false, label: null, rect: null, count: 0, global: false }))
    return e
  }
  for (const st of steps) {
    const [f, t] = [byId.get(st.from), byId.get(st.to)]
    if (!f || !t || f === t || f.device !== t.device) continue
    const e = edge(f.id, t.id)
    e.step = true
    if (!st.rect) continue
    const r = st.rect
    const door = spots.get(f.id)?.find((p) => p.x === r.x && p.y === r.y && p.w === r.w && p.h === r.h)
    if (door && door.to === t.id) continue
    // The app may have sent the visitor on from where the link points. The door keeps its address.
    const named = door && find(f, door.href)
    if (door && (!named || named.like || placeOf(byId.get(named.to)?.path ?? '') === placeOf(t.path))) door.to ??= t.id
    if (!e.via) Object.assign(e, { via: 'click', label: st.label ?? '', rect: r })
    e.count++
  }
  for (const s of screens)
    for (const p of spots.get(s.id) ?? []) {
      const found = p.to ? null : find(s, p.href)
      if (found) p.to = found.to
      if (found?.like) p.like = true
      if (!p.to || p.to === s.id) continue
      const e = edge(s.id, p.to)
      if (!e.via || (e.like && !p.like)) {
        Object.assign(e, { via: 'link', label: p.label, rect: { x: p.x, y: p.y, w: p.w, h: p.h } })
        if (p.like) e.like = true
        else delete e.like
      }
      if (e.via === 'link') e.count++
    }

  // A menu: what at least two in five screens of an area link to, from five screens up.
  const room = (/** @type {string} */ id) => `${byId.get(id)?.device} ${byId.get(id)?.area}`
  const size = new Map()
  for (const s of screens) size.set(room(s.id), (size.get(room(s.id)) ?? 0) + 1)
  const seen = new Map()
  for (const e of edges.values()) if (e.via === 'link') {
    const k = `${room(e.from)} ${e.to}`
    seen.set(k, (seen.get(k) ?? 0) + 1)
  }
  for (const e of edges.values()) {
    const n = seen.get(`${room(e.from)} ${e.to}`) ?? 0
    e.global = e.via === 'link' && !e.step && n >= 5 && n >= size.get(room(e.from)) * 0.4
  }
  return [...edges.values()]
}
