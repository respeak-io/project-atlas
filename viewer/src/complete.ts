/** What an atlas must have for every view to show all of it. No DOM. */
import type { Atlas } from '../../src/format.mjs'

/** Screens in an area or on a device that the atlas does not name: both get their id as a name, so that no view leaves such a screen out. */
export function complete(atlas: Atlas): Atlas {
  const areas = new Map(atlas.areas.map((a) => [a.id, a]))
  const devices = new Map(Object.entries(atlas.devices))
  for (const { area, device, size } of atlas.screens) {
    if (!areas.has(area)) areas.set(area, { id: area, name: area || 'Without an area', blurb: '' })
    if (!devices.has(device)) devices.set(device, { label: device, width: size.w, height: size.h, touch: false })
  }
  return { ...atlas, areas: [...areas.values()], devices: Object.fromEntries(devices) }
}
