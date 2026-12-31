/** How much two pictures of one screen differ. The command line sends `differ` to a page, the viewer imports it. */

/** Below this share of differing pixels (percent) a screen counts as the same. */
export const NOISE = 0.05

/**
 * @typedef {import('./format.mjs').Rect} Rect
 * @typedef {import('./format.mjs').Part} Part
 * @typedef {{ url: string, width: number, varies?: Rect[], lines?: Rect[], parts?: Part[] }} Source
 *   `width`: of the screen in CSS pixels, so a capture with twice the pixels is no change. `varies`:
 *   what differs in every capture, in the same CSS pixels. `lines`: from `moved`, left out too and not counted. `parts`: the screen's own, left out when it has none.
 * @typedef {{ key: string, name: string, share: number, whole: number }} PartFound
 *   A part of either picture. `share`: of its own pixels, in percent. `whole`: of the whole picture's.
 */

/**
 * The lines of either picture in which nothing but a value that varies is different. Another time is a little wider,
 * and the words beside it move.
 * @param {Pick<import('./format.mjs').Shown, 'lines'>} was @param {Pick<import('./format.mjs').Shown, 'lines'>} now
 * @returns {[Rect[], Rect[]]}
 */
export function moved(was, now) {
  /** @type {[Rect[], Rect[]]} */
  const out = [[], []]
  const [then, there] = [was, now].map((s) => {
    /** @type {Map<string, import('./format.mjs').Line[]>} */
    const by = new Map()
    for (const l of s.lines ?? []) by.set(`${l.text}\n${l.look}`, [...(by.get(`${l.text}\n${l.look}`) ?? []), l])
    return by
  })
  for (const [key, all] of there) {
    const old = then.get(key)
    // With one more or less of the same nobody knows which is which.
    if (old?.length !== all.length) continue
    all.forEach((b, i) => {
      const a = old[i]
      // Boxes are rounded. Further than it got wider the value has not moved it.
      if (Math.abs(a.h - b.h) > 2 || Math.abs(a.x - b.x) > Math.abs(a.w - b.w) + 2) return
      for (const [k, { x, y, w, h }] of [a, b].entries()) out[k].push({ x, y, w, h })
    })
  }
  return out
}

/** Two screens as `differ` takes them. @param {import('./format.mjs').Shown} was @param {import('./format.mjs').Shown} now @param {readonly string[]} urls @returns {Source[]} */
export function sourcesOf(was, now, urls) {
  const lines = moved(was, now)
  return [was, now].map((s, i) => ({ url: urls[i], width: s.size.w, varies: s.varies, lines: lines[i], parts: s.parts }))
}

/**
 * Runs in a page, self-contained. The shorter picture counts as different from its end on. The
 * pixels under the boxes of both pictures do not count as different, but the share is of the whole
 * picture. `ignored`: boxes the two really differ in; those that overlap are one. `broken`: the
 * address of a picture that is none.
 *
 * When both pictures come with parts, each part is compared with its counterpart, from its own upper
 * left corner, and `share` is about the rest. A header or footer is cut out over the whole width, and
 * what is between two of them is compared from its own top: a header that grew moves nothing.
 * @param {Source[]} sources the earlier and the later picture
 * @param {boolean} [where] also answer with the places that differ, in CSS pixels of the later one
 * @returns {Promise<{ share: number, ignored: number, parts?: PartFound[], places?: Rect[], broken?: undefined } | { broken: string }>}
 */
export async function differ(sources, where = false) {
  /**
   * @typedef {{ x: number, w: number, rows: number[][] }} Cut  columns of one picture, and rows of it under one another: [from, to]
   * @typedef {{ cut: (Cut | null)[], lead?: number[], hide?: Rect[][], ends?: boolean, by?: number, also?: number[] }} Job
   *   What is laid over one another. `lead`: how much further down each one begins. `hide`: what of each is compared
   *   elsewhere. `ends`: one may be longer, if only by empty space. `by`: as in `lay`, and `also` other values of it
   * @typedef {{ job: Job, off: Uint8Array, w: number, h: number, count: number, hits: Set<number> }} Seen
   */
  const [had, has] = sources.map((s) => s.parts ?? [])
  const apart = sources.every((s) => s.parts?.length)
  const kind = (/** @type {Part} */ p) => /^(header|footer|nav|aside)(?=[.#: ]|$)/.exec(p.key)?.[0] ?? p.key
  const pairs = has.map((now) => ({ key: now.key, name: now.name, at: [had.find((p) => p.key === now.key), /** @type {Part | undefined} */ (now)] }))
  const lost = had.filter((p) => !has.some((o) => o.key === p.key))
  // A class was renamed: the only header is still the header.
  for (const p of pairs.filter((p, _, all) => !p.at[0] && all.filter((o) => !o.at[0] && kind(/** @type {Part} */ (o.at[1])) === kind(/** @type {Part} */ (p.at[1]))).length === 1)) {
    const like = lost.filter((o) => kind(o) === kind(/** @type {Part} */ (p.at[1])))
    if (like.length === 1) p.at[0] = lost.splice(lost.indexOf(like[0]), 1)[0]
  }
  pairs.push(...lost.map((p) => ({ key: p.key, name: p.name, at: [p, undefined] })))

  const load = (/** @type {string} */ u) => fetch(u).then((r) => (r.ok ? r.blob() : null)).catch(() => null)
  const decode = async (/** @type {Blob | null} */ blob, /** @type {string} */ u) => (blob && (await createImageBitmap(blob).catch(() => null))) ?? u
  const files = await Promise.all(sources.slice(0, 2).map((s) => load(s.url)))
  const [f, g] = files
  // Most screens of an app nobody changed are the same file, byte for byte. One look says that it is a picture.
  if (f && g && f.size === g.size && sources[0].width === sources[1].width) {
    const [a, b] = await Promise.all([f, g].map(async (file) => new Uint8Array(await file.arrayBuffer())))
    if (a.every((v, i) => v === b[i])) {
      const image = await decode(f, sources[0].url)
      if (typeof image === 'string') return { broken: image }
      image.close()
      return { share: 0, ignored: 0, ...(apart ? { parts: pairs.map(({ key, name }) => ({ key, name, share: 0, whole: 0 })) } : {}), ...(where ? { places: [] } : {}) }
    }
  }
  const [x, y] = await Promise.all(files.map((file, i) => decode(file, sources[i].url)))
  if (typeof x === 'string') return { broken: x }
  if (typeof y === 'string') return { broken: y }
  const images = [x, y]
  // Both at half the size of the one with fewer pixels: `scale` pixels to a CSS pixel.
  const ratios = images.map((i, n) => i.width / sources[n].width)
  const scale = Math.min(...ratios) / 2
  const high = images.map((i, n) => i.height / ratios[n])

  /** Pixels of one side in the drawing: where each stretch of its rows is. */
  const stretches = (/** @type {number} */ i, /** @type {Cut} */ cut, lead = 0, s = scale) => {
    let top = Math.round(lead * s)
    return cut.rows.map(([from, to]) => {
      const tall = Math.floor(((Math.round(to * ratios[i]) - Math.round(from * ratios[i])) * s) / ratios[i])
      return { from, top, end: (top += tall) }
    })
  }
  const pixels = async (/** @type {number} */ i, /** @type {Cut | null} */ cut, /** @type {number} */ w, /** @type {number} */ h, lead = 0, s = scale) => {
    // Older WebKit has only the element, and that not in a worker.
    const canvas = typeof OffscreenCanvas === 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h)
    const g = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d'))
    g.imageSmoothingQuality = 'high'
    const [image, k] = [images[i], ratios[i]]
    for (const { from, top, end } of cut ? stretches(i, cut, lead, s) : []) {
      const { x, w } = /** @type {Cut} */ (cut)
      const [left, up] = [Math.round(x * k), Math.round(from * k)]
      const wide = Math.floor(((Math.round((x + w) * k) - left) * s) / k)
      if (!wide || end <= top) continue
      if (!apart) g.drawImage(image, 0, 0, wide, end)
      else {
        // Cut out first: halving goes by pairs of rows counted from the picture's top, and a text moved by an odd number would be drawn another way.
        const piece = await createImageBitmap(image, left, up, Math.round((wide * k) / s), Math.round(((end - top) * k) / s))
        g.drawImage(piece, 0, top, wide, end - top)
        piece.close()
      }
    }
    return g.getImageData(0, 0, w, h).data
  }
  /** Every pixel a box touches, also with a part of itself only. */
  const under = (/** @type {number} */ i, /** @type {Cut | null} */ cut, /** @type {Rect} */ r, /** @type {number} */ w, /** @type {number} */ h, lead = 0, s = scale) => !cut ? [] : stretches(i, cut, lead, s).map(({ from, top, end }) => ({
    l: Math.max(0, Math.floor((r.x - cut.x) * s)), t: Math.max(0, top + Math.max(0, Math.floor((r.y - from) * s))),
    r: Math.min(w, Math.ceil((r.x + r.w - cut.x) * s)), b: Math.min(h, apart ? end : h, top + Math.ceil((r.y + r.h - from) * s)),
  })).filter((o) => o.r > o.l && o.b > o.t)
  const near = (/** @type {Uint8ClampedArray} */ p, /** @type {number} */ n, /** @type {Uint8ClampedArray} */ q, /** @type {number} */ m) => {
    const [i, j] = [n * 4, m * 4]
    return Math.abs(p[i] - q[j]) + Math.abs(p[i + 1] - q[j + 1]) + Math.abs(p[i + 2] - q[j + 2]) + Math.abs(p[i + 3] - q[j + 3]) <= 48
  }
  /** One with the most frequent colour of those pixels `each` goes through; -1 when there are none. */
  const ground = (/** @type {Uint8ClampedArray} */ d, /** @type {(see: (n: number) => void) => void} */ each) => {
    const often = new Uint32Array(1 << 15)
    let [ref, most] = [-1, 0]
    each((n) => {
      const i = n * 4
      if (!d[i + 3]) return
      const times = ++often[((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3)]
      if (times > most) [ref, most] = [n, times]
    })
    return ref
  }

  /** So many pixels of something that stands still may look another way: the picture lost a little when it was saved. */
  const MISSES = 64
  const varies = sources.flatMap((s, side) => (s.varies ?? []).map((r) => ({ side, r })))
  /** Boxes that overlap are one: the number of each one's group. */
  const group = varies.map((_, i) => i)
  const first = (/** @type {number} */ i) => {
    while (group[i] !== i) i = group[i]
    return i
  }

  /** @param {Job} job @returns {Promise<Seen>} */
  const look = async (job) => {
    const { cut, lead = [0, 0], hide = [[], []], ends = false, by = 0, also = [] } = job
    const w = Math.max(...cut.map((c, i) => (c ? Math.floor(((Math.round((c.x + c.w) * ratios[i]) - Math.round(c.x * ratios[i])) * scale) / ratios[i]) : 0)))
    const tall = cut.map((c, i) => (c ? (stretches(i, c, lead[i]).at(-1)?.end ?? 0) : 0))
    const h = Math.max(...tall)
    const off = new Uint8Array(w * h)
    /** @type {Set<number>} */
    const hits = new Set()
    if (!off.length) return { job, off, w, h, count: 0, hits }
    const [p, q] = [await pixels(0, cut[0], w, h, lead[0]), await pixels(1, cut[1], w, h, lead[1])]
    for (let n = 0; n < off.length; n++) if (!near(p, n, q, n)) off[n] = 1

    const wipe = (/** @type {{ l: number, t: number, r: number, b: number }} */ { l, t, r, b }) => {
      let hit = false
      for (let row = t; row < b; row++) {
        const line = off.subarray(row * w + l, row * w + r)
        if (!hit && line.includes(1)) hit = true
        line.fill(0)
      }
      return hit
    }
    if (hide.some((rects) => rects.length)) {
      // 1 and 2: under a box of the earlier or the later one. 4 and 8: or right beside it, where it was rounded.
      const mask = new Uint8Array(off.length)
      hide.forEach((rects, i) => rects.forEach((r) => [0, 1].forEach((more) => {
        for (const o of under(i, cut[i], { x: r.x - more, y: r.y - more, w: r.w + 2 * more, h: r.h + 2 * more }, w, h, lead[i]))
          for (let row = o.t; row < o.b; row++) for (let n = row * w + o.l; n < row * w + o.r; n++) mask[n] |= (more ? 4 : 1) << i
      })))
      for (let n = 0; n < off.length; n++) if (mask[n] & 3) off[n] = 0
      // Under a box of one picture alone, as of a menu that got shorter, the other may show something new.
      hide.forEach((rects, i) => rects.forEach((r) => {
        const d = i ? p : q
        const each = (/** @type {(n: number) => void} */ see) => {
          for (const o of under(i, cut[i], r, w, h, lead[i]))
            for (let row = o.t; row < o.b; row++) for (let n = row * w + o.l; n < row * w + o.r; n++) if (!(mask[n] & (8 >> i))) see(n)
        }
        const ref = ground(d, each)
        if (ref >= 0) each((n) => { if (d[n * 4 + 3] && !near(d, n, d, ref)) off[n] = 1 })
      }))
    }
    const boxes = varies.flatMap(({ side, r }, id) => under(side, cut[side], r, w, h, lead[side]).map((o) => ({ ...o, id })))
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) group[first(b.id)] = first(a.id)
    })
    for (const o of boxes) if (wipe(o)) hits.add(o.id)
    sources.forEach((s, i) => (s.lines ?? []).forEach((r) => under(i, cut[i], r, w, h, lead[i]).forEach(wipe)))

    // What stands in the window, or at the lower edge, did not move with the rest: laid the other way it is the same.
    const steps = also.map((other) => Math.round((by - other) * scale) * w).filter(Boolean)
    if (steps.length) {
      const there = (/** @type {Uint8ClampedArray} */ d, /** @type {number} */ n) => n >= 0 && n < off.length && d[n * 4 + 3] > 0
      const alike = (/** @type {Uint8ClampedArray} */ d, /** @type {Uint8ClampedArray} */ o, /** @type {number} */ n, /** @type {number} */ way) => steps.some((s) => there(o, n + way * s) && near(d, n, o, n + way * s))
      const patch = new Int32Array(off.length)
      /**
       * Whether the whole patch of one colour that a pixel of `d` is in stands in `o` too, laid the other way, and has
       * left its place there. Each pixel of a bar that grew has a like one there, but not the bar.
       */
      const stood = (/** @type {Uint8ClampedArray} */ d, /** @type {Uint8ClampedArray} */ o, /** @type {number} */ way) => {
        const of = new Int32Array(off.length) // the number of each pixel's patch
        /** @type {{ like: number, open: boolean, ok: boolean }[]} `open`: not looked at to its end, `like`: a pixel of its usual colour */
        const known = [{ like: 0, open: false, ok: false }]
        return (/** @type {number} */ at) => {
          if (!there(d, at)) return false
          const mine = known[of[at]]
          // The edge of a letter may have been taken along with the ground without being like it.
          if (of[at] && (!mine.open || near(d, at, d, mine.like))) return mine.ok
          const id = known.length
          const missed = steps.map(() => 0)
          const left = steps.map(() => 0)
          let [size, differs, moved, like] = [1, 0, false, at]
          patch[0] = at
          of[at] = id
          for (let k = 0; k < size && !moved; k++) {
            const n = patch[k]
            if (off[n] && there(o, n)) differs++
            for (let j = 0; j < steps.length; j++) {
              const m = n + way * steps[j]
              if (!there(o, m) || !near(d, n, o, m)) missed[j]++
              else if (off[m]) left[j]++
            }
            const c = n % w
            for (let side = 0; side < 4; side++) {
              const m = side === 0 ? (c ? n - 1 : -1) : side === 1 ? (c < w - 1 ? n + 1 : -1) : side === 2 ? n - w : n + w
              if (m < 0 || m >= off.length || of[m] === id || !there(d, m) || !near(d, at, d, m)) continue
              const other = known[of[m]]
              if (of[m] && !other.open) continue
              if (of[m] && near(d, at, d, other.like)) [moved, like] = [true, other.like]
              else patch[size++] = m, (of[m] = id)
            }
            // The ground of a whole page is soon known not to be one that stood.
            if (!moved && missed.every((x) => x > MISSES)) {
              moved = true
              like = ground(d, (see) => { for (let k = 0; k < size; k++) see(patch[k]) })
            }
          }
          const ok = !moved && steps.some((_, j) => missed[j] <= Math.min(size * 0.01, MISSES) && left[j] > 0 && left[j] * 4 >= differs)
          known.push({ like, open: moved, ok })
          return ok
        }
      }
      const [then, now] = [stood(p, q, -1), stood(q, p, 1)]
      const gone = []
      for (let n = 0; n < off.length; n++)
        if (off[n] && (!there(q, n) || alike(q, p, n, 1)) && (!there(p, n) || alike(p, q, n, -1)) && (then(n) || now(n))) gone.push(n)
      for (const n of gone) off[n] = 0
    }

    /** Rows only one side has are empty space when they go on as the row `like` does, or have the colour of the page's edges. */
    const empty = (/** @type {number} */ from, /** @type {number} */ to, /** @type {Uint8ClampedArray} */ d, /** @type {number} */ like) => {
      const edge = ground(d, (see) => {
        for (let row = 0; row < h; row++) if (row < from || row >= to) [row * w, row * w + w - 1].forEach(see)
      })
      // A few faint pixels of a letter that stood there may be left over: they still count, the rows do not.
      const goesOn = (/** @type {(column: number) => number} */ ref) => {
        const strays = []
        for (let n = from * w; n < to * w; n++) if (off[n] && !near(d, n, d, ref(n % w)) && strays.push(n) > 8) return false
        off.fill(0, from * w, to * w)
        for (const n of strays) off[n] = 1
        return true
      }
      // With no other row there is nothing to go on from but the first.
      if (edge < 0) goesOn((c) => from * w + c)
      else if (!goesOn(() => edge) && like < h) goesOn((c) => like * w + c)
    }
    // Below the last footer one picture may have nothing at all, where the page was shorter than the window.
    if (apart && (ends ? cut[0] && cut[1] : tall[0] && tall[1])) {
      const [short, long] = [Math.min(...tall), tall[0] > tall[1] ? p : q]
      if (ends) {
        const [a, b] = lead.map((l) => Math.round(l * scale))
        empty(0, Math.max(a, b), a < b ? p : q, Math.max(a, b))
        empty(short, h, long, short - 1)
      } else if (short < h && h - short <= Math.ceil(scale)) empty(short, h, long, short - 1) // Its height was rounded.
    }
    let count = 0
    for (const o of off) count += o
    return { job, off, w, h, count, hits }
  }

  const drop = (/** @type {number[][]} */ rows, /** @type {number} */ n) => rows.flatMap(([from, to]) => {
    const less = Math.min(n, to - from)
    n -= less
    return to - from - less > 0 ? [[from + less, to]] : []
  })
  const keep = (/** @type {number[][]} */ rows, /** @type {number} */ n) => rows.flatMap(([from, to]) => {
    const some = Math.min(n, to - from)
    n -= some
    return some > 0 ? [[from, from + some]] : []
  })
  const long = (/** @type {Cut | null} */ c) => (c ? c.rows.reduce((sum, [from, to]) => sum + to - from, 0) : 0)

  /**
   * The job with row r of the earlier one over row r + `by` of the later one. What then has no counterpart at the
   * top is a rounding, and left out with `less`; otherwise it has to be empty.
   * @param {Job} job @param {{ by: number, less: boolean }} way @returns {Job}
   */
  const lay = (job, { by, less }) => {
    const more = [Math.max(0, -by), Math.max(0, by)]
    if (!less) return { ...job, by, lead: [more[1], more[0]] }
    let cut = job.cut.map((c, i) => c && { ...c, rows: drop(c.rows, more[i]) })
    const all = cut.map(long)
    if (Math.abs(by) <= 1 && Math.abs(all[0] - all[1]) <= 1.01) cut = cut.map((c) => c && { ...c, rows: keep(c.rows, Math.min(...all)) })
    return { ...job, by, cut }
  }

  const STRIP = 300
  /** The way that fits best where the two begin to differ, in the pictures' own pixels. @param {Job} job @param {number} top @param {{ by: number, less: boolean }[]} ways */
  const probe = async ({ cut, hide = [[], []] }, top, ways) => {
    const k = ratios[0]
    if (k !== ratios[1] || !cut[0] || !cut[1]) return undefined
    const far = Math.max(...ways.map((o) => Math.abs(o.by)))
    const base = [top, Math.max(0, top - far)]
    const strips = cut.map((c, i) => ({ .../** @type {Cut} */ (c), rows: keep(drop(/** @type {Cut} */ (c).rows, base[i]), i ? STRIP + 2 * far : STRIP) }))
    const w = Math.round(strips[0].w * k)
    const tall = strips.map((c, i) => stretches(i, c, 0, k).at(-1)?.end ?? 0)
    if (!w || !tall[0] || !tall[1] || w !== Math.round(strips[1].w * k)) return undefined
    const data = await Promise.all(strips.map((c, i) => pixels(i, c, w, tall[i], 0, k)))
    // Nothing to see there: no match and no difference.
    strips.forEach((c, i) => {
      for (const r of [...hide[i], ...(sources[i].varies ?? []), ...(sources[i].lines ?? [])])
        for (const { l, t, r: right, b } of under(i, c, r, w, tall[i], 0, k)) for (let row = t; row < b; row++) data[i].fill(0, (row * w + l) * 4, (row * w + right) * 4)
    })
    let best = { score: Infinity, way: ways[0] }
    for (const way of [{ by: 0, less: true }, ...ways]) {
      const move = Math.round((top + way.by - base[1]) * k)
      let [count, all] = [0, 0]
      for (let row = Math.max(0, -move); row < Math.min(tall[0], tall[1] - move); row++)
        for (let c = row % 2; c < w; c += 2) {
          const [n, m] = [row * w + c, (row + move) * w + c]
          if (!data[0][n * 4 + 3] || !data[1][m * 4 + 3]) continue
          all++
          if (!near(data[0], n, data[1], m)) count++
        }
      if (all > (tall[0] * w) / 8 && count / all < best.score) best = { score: count / all, way }
    }
    return best.way.by ? best.way : undefined
  }

  /** @param {Job} job @param {{ by: number, less: boolean }[]} ways */
  const fit = async (job, ways) => {
    const plain = await look(job)
    if (!plain.count || !ways.length) return plain
    const way = await probe(job, Math.floor(plain.off.indexOf(1) / plain.w) / scale, ways)
    const other = way && (await look(lay(job, way)))
    return other && other.count < plain.count ? other : plain
  }
  // Boxes are in whole CSS pixels, what they stand for is not: two pixels up or down.
  const nudges = [1, -1, 2, -2].map((n) => ({ by: n / ratios[0], less: true })).filter((o) => Math.abs(o.by) <= 1)

  const w = Math.max(...images.map((i, n) => Math.floor((i.width * scale) / ratios[n])))
  const h = Math.max(...images.map((i, n) => Math.floor((i.height * scale) / ratios[n])))
  const full = (/** @type {number} */ i, /** @type {number[][]} */ rows) => ({ x: 0, w: sources[i].width, rows })
  const percent = (/** @type {number} */ n, /** @type {number} */ of, digits = 2) => (of ? Math.round((n / of) * 10 ** (digits + 2)) / 10 ** digits : 0)

  /** @type {Seen[]} */
  const rest = []
  /** @type {Seen[]} */
  const own = []
  if (!apart) rest.push(await look({ cut: [0, 1].map((i) => full(i, [[0, high[i]]])) }))
  else {
    const parts = [0, 1].map((i) => pairs.flatMap((p) => p.at[i] ?? []))
    const beside = (/** @type {Rect} */ a, /** @type {Rect} */ b) => b.x + b.w <= a.x + 2 || b.x >= a.x + a.w - 2
    /** Over the whole width, alone or with the menus that go on beside it; or in the middle, with nothing at its sides. */
    const spans = (/** @type {Part} */ p, /** @type {number} */ i) => {
      const { width } = sources[i]
      const others = parts[i].filter((o) => o !== p && o.y <= p.y + 2 && o.y + o.h >= p.y + p.h - 2 && beside(p, o))
      return others.reduce((sum, o) => sum + o.w, p.w) >= width * 0.9 || (p.w >= width / 2 && Math.abs(2 * p.x + p.w - width) <= width * 0.1)
    }
    const bands = pairs.filter((p) => p.at.every((o, i) => !o || spans(o, i)))
    const sides = pairs.filter((p) => !bands.includes(p))
    const cutOut = [0, 1].map((i) => bands.flatMap((p) => p.at[i] ?? []))
    const free = (/** @type {number} */ i, /** @type {number} */ from, /** @type {number} */ to) => cutOut[i].reduce((left, b) =>
      left.flatMap(([f, t]) => [[f, Math.min(t, b.y)], [Math.max(f, b.y + b.h), t]]).filter(([f, t]) => t > f), [[from, to]].filter(([f, t]) => t > f))
    const end = (/** @type {Part} */ p) => p.y + p.h
    /** In the middle, with a strip of the page on either side. */
    const lone = (/** @type {typeof pairs[0]} */ p) => p.at.every((o, i) => o && o.w < sources[i].width * 0.9 && !parts[i].some((s) => s !== o && s.y <= o.y + 2 && end(s) >= end(o) - 2 && beside(o, s)))

    /** @type {Map<typeof pairs[0], Seen>} */
    const seen = new Map()
    for (const p of bands) {
      const band = p.at.map((o, i) => (o ? full(i, [[o.y, Math.min(end(o), high[i])]]) : null))
      const others = p.at.map((o, i) => (o ? parts[i].filter((s) => s !== o && beside(o, s)) : []))
      const ways = p.at[0]?.y || p.at[1]?.y ? nudges : []
      const alone = lone(p)
      seen.set(p, await fit({ cut: alone ? band.map((c, i) => c && { ...c, x: /** @type {Part} */ (p.at[i]).x, w: /** @type {Part} */ (p.at[i]).w }) : band, hide: others }, ways))
      if (alone) rest.push(await fit({ cut: band, hide: others.map((all, i) => [.../** @type {Part[]} */ ([p.at[i]]), ...all]), ends: true }, ways))
    }
    for (const p of sides) {
      // Where a header lies over the menu's end, that is the header's.
      const cut = p.at.map((o, i) => {
        if (!o) return null
        const over = cutOut[i].filter((b) => !beside(o, b))
        const top = Math.max(o.y, ...over.filter((b) => b.y <= o.y + 2).map(end))
        return { x: o.x, w: o.w, rows: [[top, Math.min(high[i], end(o), ...over.filter((b) => end(b) >= end(o) - 2 && b.y > top).map((b) => b.y))]].filter(([f, t]) => t > f) }
      })
      seen.set(p, await fit({ cut, ends: true, also: [0, long(cut[1]) - long(cut[0])] }, nudges))
    }
    own.push(...pairs.map((p) => /** @type {Seen} */ (seen.get(p))))

    // From one band both have to the next.
    /** @type {typeof bands} */
    const marks = []
    for (const p of bands.filter((p) => p.at[0] && p.at[1]).sort((a, b) => /** @type {Part} */ (a.at[0]).y - /** @type {Part} */ (b.at[0]).y))
      if (!marks.length || /** @type {Part} */ (p.at[1]).y >= /** @type {Part} */ (marks[marks.length - 1].at[1]).y) marks.push(p)
    for (let k = 0; k <= marks.length; k++) {
      const [above, below] = [marks[k - 1], marks[k]]
      const cut = [0, 1].map((i) => full(i, free(i, above ? end(/** @type {Part} */ (above.at[i])) : 0, below ? /** @type {Part} */ (below.at[i]).y : high[i])))
      const starts = cut.map((c) => c.rows[0]?.[0] ?? 0)
      const hide = [0, 1].map((i) => sides.flatMap((p) => {
        const rows = p.at.map((o, n) => (o ? cut[n].rows.reduce((sum, [f, t]) => sum + Math.max(0, Math.min(t, o.y) - f), 0) : 0))
        // One that moved has moved with the page, and what is there now has to be looked at.
        const moved = p.at[0] && p.at[1] && (Math.abs(rows[0] - rows[1]) > 2 || Math.abs(p.at[0].x - p.at[1].x) > 2)
        return moved ? [] : (p.at[i] ?? [])
      }))
      const stays = starts[0] - starts[1]
      const middle = (long(cut[1]) - long(cut[0])) / 2
      // Only what is above or below can have moved it as a whole.
      const firm = !stays && !(above && seen.get(above)?.count) && !(below && seen.get(below)?.count)
      const ways = firm ? [] : [
        ...(stays ? [{ by: stays, less: false }] : []), ...nudges,
        ...(middle ? [{ by: middle, less: false }, ...nudges.map((n) => ({ by: middle + n.by, less: false }))] : []),
      ]
      rest.push(await fit({ cut, hide, ends: true, also: [0, stays] }, ways))
    }
  }
  for (const i of images) i.close()
  const all = [...rest, ...own]
  const ignored = new Set(all.flatMap((s) => [...s.hits]).map(first)).size
  const found = {
    share: percent(rest.reduce((sum, s) => sum + s.count, 0), w * h), ignored,
    ...(apart ? { parts: own.map((s, i) => ({ key: pairs[i].key, name: pairs[i].name, share: pairs[i].at.every(Boolean) ? percent(s.count, s.off.length) : 100, whole: percent(s.count, w * h, 4) })) } : {}),
  }
  if (!where) return found

  // Letters and words of one text are one place: pixels in cells, and cells that touch belong together.
  const CELL = 8
  /** @param {Seen} s @returns {Rect[]} */
  const places = ({ job: { cut, lead = [0, 0] }, off, w, h }) => {
    const i = cut[1] ? 1 : 0
    const from = /** @type {Cut} */ (cut[i])
    const rows = from ? stretches(i, from, lead[i]) : []
    /** The row of the picture, also beside its ends. */
    const real = (/** @type {number} */ row) => {
      const r = rows.findLast((o) => o.top <= row) ?? rows[0]
      return r ? r.from + (row - r.top) / scale : row / scale
    }
    const wide = Math.ceil(w / CELL)
    /** @type {Set<number>} */
    const cells = new Set()
    for (let n = 0; n < off.length; n++) if (off[n]) cells.add(Math.floor(n / w / CELL) * wide + Math.floor((n % w) / CELL))
    /** @type {Rect[]} */
    const out = []
    for (const first of cells) {
      cells.delete(first)
      const [part, box] = [[first], { l: w, t: h, r: 0, b: 0 }]
      for (const cell of part) {
        const [cx, cy] = [cell % wide, Math.floor(cell / wide)]
        for (let row = cy * CELL; row < Math.min(h, (cy + 1) * CELL); row++)
          for (let col = cx * CELL; col < Math.min(w, (cx + 1) * CELL); col++)
            if (off[row * w + col]) Object.assign(box, { l: Math.min(box.l, col), t: Math.min(box.t, row), r: Math.max(box.r, col + 1), b: Math.max(box.b, row + 1) })
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++)
            if (cx + dx >= 0 && cx + dx < wide && cells.delete(cell + dy * wide + dx)) part.push(cell + dy * wide + dx)
      }
      const [top, end] = [real(box.t), real(box.b - 1) + 1 / scale]
      out.push({ x: from.x + box.l / scale, y: top, w: (box.r - box.l) / scale, h: end - top })
    }
    return out
  }
  return { ...found, places: all.flatMap(places) }
}
