/** Makes a small picture of the first window of a page, beside the viewer: decoding a long page takes too long in it. */

export interface Order { n: number; url: string; /** Width by height of the window. */ ratio: number; high: number }
export interface Made { n: number; blob: Blob | null }

addEventListener('message', async (e: MessageEvent<Order>) => {
  const { n, url, ratio, high } = e.data
  postMessage({ n, blob: await make(url, ratio, high).catch(() => null) } satisfies Made)
})

async function make(url: string, ratio: number, high: number): Promise<Blob | null> {
  const r = await fetch(url)
  if (!r.ok) return null
  const page = await createImageBitmap(await r.blob())
  let [from, w, h]: [CanvasImageSource, number, number] = [page, page.width, Math.min(page.height, Math.round(page.width / ratio))]
  const goal = Math.min(1, high / h)
  const [gw, gh] = [Math.max(1, Math.round(w * goal)), Math.max(1, Math.round(h * goal))]
  let canvas: OffscreenCanvas
  // By halves: to a tenth in one go leaves specks instead of text.
  do {
    const [nw, nh] = [Math.max(gw, Math.ceil(w / 2)), Math.max(gh, Math.ceil(h / 2))]
    canvas = new OffscreenCanvas(nw, nh)
    const g = canvas.getContext('2d')!
    g.imageSmoothingQuality = 'high'
    g.drawImage(from, 0, 0, w, h, 0, 0, nw, nh)
    ;[from, w, h] = [canvas, nw, nh]
  } while (w > gw)
  page.close()
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.92 })
}
