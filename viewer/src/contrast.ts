/** Whether text can be read on what lies under it. No DOM. */
export type Rgb = readonly [number, number, number]

const light = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** As WCAG measures it: 1 is no difference, 21 is black on white. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [light(a), light(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** `text`, moved towards `ink` only as far as it takes to be read on all of `grounds`. */
export function legible(text: Rgb, ink: Rgb, grounds: readonly Rgb[], least = 4.5): Rgb {
  for (let t = 0; t < 1; t += 0.04) {
    const c = text.map((v, i) => Math.round(v + (ink[i] - v) * t)) as unknown as Rgb
    if (grounds.every((g) => contrast(c, g) >= least)) return c
  }
  return ink
}

const hsl = ([r, g, b]: Rgb): Rgb => {
  const [x, y, z] = [r / 255, g / 255, b / 255]
  const [most, least] = [Math.max(x, y, z), Math.min(x, y, z)]
  const d = most - least
  const h = !d ? 0 : most === x ? ((y - z) / d + 6) % 6 : most === y ? (z - x) / d + 2 : (x - y) / d + 4
  const l = (most + least) / 2
  return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l]
}
const rgb = ([h, s, l]: Rgb): Rgb => [0, 8, 4].map((n) => {
  const k = (n + h / 30) % 12
  return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
}) as unknown as Rgb

/** Closer than this in hue, and two marks of the same size are one colour. In degrees. */
const NEAR = 25

/** `warn`, unless `route` is nearly the same colour: then further to the red, or to the yellow for a `route` that is red itself. */
export function apart(warn: Rgb, route: Rgb): Rgb {
  const [w, r] = [hsl(warn), hsl(route)]
  const between = Math.abs(((w[0] - r[0] + 540) % 360) - 180)
  // A grey has no hue to be mistaken for.
  if (between >= NEAR || r[1] < 0.15 || w[1] < 0.15) return warn
  return rgb([r[0] >= 30 && r[0] < 180 ? Math.max(8, r[0] - 36) : (r[0] + 38) % 360, w[1], w[2]])
}
