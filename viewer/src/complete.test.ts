import { describe, expect, it } from 'vitest'
import type { Atlas } from '../../src/format.mjs'
import { complete } from './complete'

const atlas = (areas: Atlas['areas'], devices: Atlas['devices'], screens: object[]) => ({ areas, devices, screens }) as unknown as Atlas
const guest = { id: 'guest', name: 'Guests', blurb: '' }
const phone = { label: 'Phone', width: 390, height: 844, touch: true }

describe('complete', () => {
  it('leaves what is whole as it is', () => {
    const a = atlas([guest], { phone }, [{ area: 'guest', device: 'phone', size: { w: 390, h: 900 } }])
    expect(complete(a)).toEqual(a)
  })
  it('names an area and a device by their ids when only a screen knows them, once and last', () => {
    const s = { area: 'lost', device: 'watch', size: { w: 200, h: 220 } }
    const got = complete(atlas([guest], { phone }, [s, s, { ...s, area: '' }]))
    expect(got.areas.map((a) => a.name)).toEqual(['Guests', 'lost', 'Without an area'])
    expect(got.devices.watch).toEqual({ label: 'watch', width: 200, height: 220, touch: false })
    expect(Object.keys(got.devices)).toEqual(['phone', 'watch'])
  })
})
