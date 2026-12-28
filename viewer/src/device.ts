/** What a device looks like, for its icon and the frame around its pictures. No DOM. */
import type { Device } from '../../src/format.mjs'
import type { Icon } from './icons'

export type Kind = 'desktop' | 'phone' | 'tablet' | 'tv'

export const KIND_ICON: Record<Kind, Icon> = { desktop: 'monitor', phone: 'smartphone', tablet: 'tablet', tv: 'tv' }

/** The atlas does not say it, but its names and sizes do. A large desktop and a television are the same size. */
export function kindOf(id: string, d: Pick<Device, 'label' | 'width' | 'height' | 'touch'>): Kind {
  if (/\b(tv|television|fernseher|beamer|projector|wall|signage)\b/i.test(`${id.replace(/[-_]/g, ' ')} ${d.label}`)) return 'tv'
  const [short, long] = [Math.min(d.width, d.height), Math.max(d.width, d.height)]
  if (d.touch) return short < 600 ? 'phone' : long <= 1400 ? 'tablet' : 'desktop'
  return short < 500 && d.width < d.height ? 'phone' : 'desktop'
}
