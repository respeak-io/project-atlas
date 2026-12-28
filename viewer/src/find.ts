/** What a search finds: a screen by what it says about itself, or by a button on it. No DOM. */
import type { Atlas, Edge, Screen } from './ctx'

export interface Entry {
  screen: Screen
  title: string
  text: string
  labels: { text: string; edge: Edge }[]
}
/** `edge`: the button or link that was found, when it was not the screen itself. */
export interface Hit { screen: Screen; edge: Edge | null; rank: number }

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const wordsOf = (q: string) => fold(q).split(/\s+/).filter(Boolean)

/** Without menu links: most screens carry the same ones, and all of them would be found. */
export function entry(atlas: Atlas, s: Screen, outs: readonly Edge[]): Entry {
  const area = atlas.areas.find((a) => a.id === s.area)?.name ?? ''
  const actor = s.actor ? (atlas.actors[s.actor] ?? '') : ''
  return {
    screen: s,
    title: fold(s.title),
    text: fold([s.title, s.path, s.group, area, actor, s.id, ...(s.checks?.headings ?? [])].join('\n')),
    labels: outs.filter((e) => e.label && !e.global && e.from !== e.to).map((edge) => ({ text: fold(edge.label!).replace(/\s+/g, ' '), edge })),
  }
}

/** Every word must be somewhere; words together count for more than words apart. */
export function hit(e: Entry, words: readonly string[]): Hit | null {
  const found = (rank: number, edge: Edge | null = null): Hit => ({ screen: e.screen, edge, rank })
  const label = (has: (text: string) => boolean) => {
    const all = e.labels.filter((l) => has(l.text))
    return (all.find((l) => l.edge.step) ?? all[0])?.edge ?? null
  }
  const phrase = words.join(' ')
  if (e.title.includes(phrase)) return found(e.title === phrase ? 0 : 1)
  const whole = label((t) => t.includes(phrase))
  if (whole) return found(2, whole)
  const rest = words.filter((w) => !e.text.includes(w))
  if (!rest.length) return found(e.text.includes(phrase) ? 3 : 4)
  const part = label((t) => rest.every((w) => t.includes(w)))
  return part && found(5, part)
}

/** In the order of the screens, better ones first. null when nothing is searched for. */
export function search(entries: readonly Entry[], q: string): Hit[] | null {
  const words = wordsOf(q)
  if (!words.length) return null
  return entries.flatMap((e) => hit(e, words) ?? []).sort((a, b) => a.rank - b.rank)
}
