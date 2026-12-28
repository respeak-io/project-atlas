/**
 * How many pixels wide a picture is, from its first 32 bytes: pixel ratios differ, and decoding twice is
 * slow. Null for any format but PNG and WebP.
 */
export function widthOf(head: ArrayBuffer): number | null {
  if (head.byteLength < 32) return null
  const d = new DataView(head)
  if (d.getUint32(0) === 0x89504e47) return d.getUint32(16)
  if (d.getUint32(0) !== 0x52494646 || d.getUint32(8) !== 0x57454250) return null
  switch (d.getUint32(12)) {
    case 0x56503858: return 1 + (d.getUint32(24, true) & 0xffffff) // VP8X
    case 0x56503820: return d.getUint16(26, true) & 0x3fff // VP8, lossy
    case 0x5650384c: return 1 + (d.getUint32(21, true) & 0x3fff) // VP8L, lossless
    default: return null
  }
}
