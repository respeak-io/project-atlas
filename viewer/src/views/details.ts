/** What is known about the large screen and is not on its picture: address, checks, findings, notes, stories. */
import './details.css'
import { button, iconButton } from '../controls'
import type { Ctx, Edge, Finding, Screen, Story } from '../ctx'
import { h } from '../dom'
import { icon } from '../icons'
import type { Asks } from './doors'
import { brief, briefly, bySeverity, type Door, isOpen, NOT_RECORDED } from './logic'
import { copy, fold, plural } from './parts'
import type { Ways } from './ways'

export interface Known { s: Screen; ins: Ways; outs: Ways; doors: Promise<Door[]> }

type Body = (Node | string | false)[]

/** `point`: lights one of the doors on the picture; null: none. */
export function details(ctx: Ctx, asks: Pick<Asks, 'follow'> & { close(): void; point(d: Door | null): void }) {
  const body = h('div', { class: 'info-body can-copy' })
  const el = h('aside', { class: 'info', id: 'about-screen', 'aria-label': 'About this screen', tabindex: '-1', hidden: true },
    h('header', { class: 'info-head' }, h('h2', {}, 'Details'), iconButton('Close', 'x', () => asks.close(), { key: 'I' })), body)
  let now: Screen | null = null

  const part = (name: string, n: number | null, ...of: Body) => h('section', { class: 'info-part' }, h('h3', {}, name, n !== null && h('span', { class: 'n' }, String(n))), ...of)

  function copyBrief(s: Screen) {
    let back = 0
    const name = 'Copy brief for an agent'
    const said = h('span', { 'aria-live': 'polite' }, name)
    const b = button('', async () => {
      const ok = await copy(brief(ctx.atlas, ctx.base, s, ctx.findings(s.id)))
      said.textContent = ok ? 'Copied' : 'Could not copy'
      b.firstElementChild!.replaceWith(icon(ok ? 'check' : 'triangleAlert'))
      clearTimeout(back)
      back = window.setTimeout(() => (said.textContent = name, b.firstElementChild!.replaceWith(icon('copy'))), 1600)
    }, { icon: 'copy' })
    b.append(said)
    b.dataset.tip = 'Address, checks and findings of this screen, as text'
    return b
  }

  /** The ways that have no list beside the picture now; which ones, the class of the view says. */
  const ways = (cls: string, name: string, { own, menu }: Ways, end: (e: Edge) => string, none: string) => {
    const list = (es: readonly Edge[]) => h('ul', { class: 'info-ways' }, ...es.map((e) => h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => asks.follow(end(e)) },
      h('span', { class: 'l' }, ctx.screen(end(e))!.title), h('span', { class: 'n' }, e.via ? briefly(e.label) : NOT_RECORDED)))))
    const el = part(name, own.length + menu.length, !own.length && !menu.length && h('p', { class: 'quiet' }, none),
      own.length > 0 && list(own.slice(0, 9)), own.length > 9 && fold(`${own.length - 9} more`, () => [list(own.slice(9))]), menu.length > 0 && fold(`${menu.length} through the menu`, () => [list(menu)]))
    el.classList.add(cls)
    return el
  }

  function notFollowed(doors: readonly Door[]) {
    const all = doors.filter((d) => d.kind === 'unknown')
    const names = (of: Door[]) => h('ul', { class: 'info-list' }, ...of.map((d) => h('li', { onpointerenter: () => asks.point(d), onpointerleave: () => asks.point(null) }, h('span', {}, briefly(d.label, 60) || 'Without a label'), h('span', { class: 'quiet' }, d.why))))
    const [lost, rest] = [all.filter((d) => d.maybe.length), all.filter((d) => !d.maybe.length)]
    return [
      ...(lost.length ? [fold(`${plural(lost.length, 'button')} that may be the one not recorded`, () => [names(lost)])] : []),
      ...(rest.length ? [fold(`${plural(rest.length, 'button or link', 'buttons and links')} not followed`, () => [names(rest)])] : []),
    ]
  }

  const finding = (f: Finding) => h('details', { class: 'info-finding' },
    h('summary', {}, h('span', { class: `mark is-${isOpen(f) ? f.severity : 'done'}` }, isOpen(f) ? f.severity : f.status === 'wontfix' ? 'will not fix' : 'fixed'), f.status === 'partly' && h('span', { class: 'quiet' }, 'partly fixed'), h('span', {}, f.title)),
    h('p', {}, f.detail || 'No more is known.'),
    f.screens.length > 1 && h('p', { class: 'quiet' }, `On ${f.screens.length} screens.`))

  function checks(s: Screen) {
    const c = s.checks
    if (!c) return part('Checks', null, h('p', { class: 'quiet' }, 'Not checked in this capture.'))
    const places = c.violations.reduce((n, v) => n + v.count, 0)
    const unsure = c.unsure.reduce((n, v) => n + v.count, 0)
    const sums: [string, boolean][] = [
      [c.violations.length ? `${plural(c.violations.length, 'accessibility rule')} broken in ${plural(places, 'place')}` : 'No accessibility rule broken', places > 0],
      [c.overflow ? `${c.overflow} px wider than the screen` : 'Fits the width of the screen', c.overflow > 0],
      [c.smallText.length ? `${plural(c.smallText.length, 'text')} smaller than 12 px` : 'No text smaller than 12 px', c.smallText.length > 0],
    ]
    return part('Checks', null,
      h('ul', { class: 'info-sums' }, ...sums.map(([t, bad]) => h('li', { class: bad ? 'is-bad' : 'is-good' }, icon(bad ? 'triangleAlert' : 'check', 13), t))),
      ...c.violations.map((v) => h('details', { class: 'info-finding' },
        h('summary', {}, h('span', { class: `mark is-${v.impact === 'critical' ? 'blocker' : v.impact === 'serious' ? 'major' : 'minor'}` }, v.impact ?? 'unrated'), h('span', {}, `${v.help} (${v.count})`)),
        ...(v.nodes?.length ? v.nodes.map((n) => h('div', { class: 'info-node' }, h('code', {}, n.target), h('p', {}, n.why), h('code', { class: 'quiet' }, n.html))) : [h('p', { class: 'quiet' }, v.id)]))),
      c.smallText.length > 0 && fold('Small text', () => [h('ul', { class: 'info-list' }, ...c.smallText.map((t) => h('li', {}, h('span', {}, t.text), h('span', { class: 'quiet' }, `${t.px} px, ${t.at}`))))]),
      unsure > 0 && fold(`${plural(unsure, 'place')} to check by eye`, () => [h('ul', { class: 'info-list' }, ...c.unsure.map((u) => h('li', {}, h('span', {}, u.id), h('span', { class: 'quiet' }, plural(u.count, 'place')))))]),
      c.headings.length > 0 && fold(plural(c.headings.length, 'heading'), () => [h('ol', { class: 'info-heads' }, ...c.headings.map((t) => {
        const [, level, text] = /^H(\d)\s+(.*)$/s.exec(t) ?? [, '1', t]
        return h('li', { style: { '--deep': Number(level) - 1 } }, h('span', { class: 'n' }, `H${level}`), text)
      }))]))
  }

  return {
    el,
    show({ s, ins, outs, doors }: Known) {
      now = s
      const { atlas } = ctx
      const stepOf = (t: Story) => t.steps.findIndex((id) => ctx.screen(id)?.screen === s.screen)
      const stories = atlas.stories.filter((t) => stepOf(t) >= 0)
      const findings = [...ctx.findings(s.id)].sort(bySeverity)
      const [open, done] = [findings.filter(isOpen), findings.filter((f) => !isOpen(f))]
      const fact = (name: string, value: string | null | undefined, cls = '') => (value ? [h('dt', {}, name), h('dd', { class: cls }, value)] : [])
      const shut = h('div', { class: 'info-shut' })
      void doors.then((list) => s === now && shut.replaceChildren(...notFollowed(list)))
      body.replaceChildren(
        h('section', { class: 'info-part' },
          h('dl', { class: 'info-facts' },
            ...fact('Path', s.path, 'info-path'), ...fact('Seen by', s.actor && (atlas.actors[s.actor] ?? s.actor)),
            ...fact('Journey', s.journey), ...fact('Size', `${s.size.w} × ${s.size.h} px`), ...fact('Language', s.locale)),
          copyBrief(s)),
        ...(findings.length ? [part('Findings', open.length || null,
          ...(open.length ? open.map(finding) : [h('p', { class: 'quiet' }, 'Nothing open.')]),
          done.length > 0 && fold(`${done.length} settled`, () => done.map(finding)))] : []),
        ways('is-outs', 'Leads to', outs, (e) => e.to, 'No way on was recorded.'),
        ways('is-ins', 'Reached from', ins, (e) => e.from, 'Nothing leads here. The capture opened it by its address.'),
        checks(s),
        ...(stories.length ? [part('Stories', stories.length, h('ul', { class: 'info-ways' }, ...stories.map((t) => h('li', {}, h('button', { class: 'item', type: 'button', onclick: () => ctx.go({ view: 'stories', story: t.id, at: String(stepOf(t) + 1) }) },
          icon('route', 13), h('span', { class: 'l' }, t.title), h('span', { class: 'n' }, `step ${stepOf(t) + 1} of ${t.steps.length}`))))))] : []),
        ...(s.notes.length ? [part('Console', s.notes.length, h('ul', { class: 'info-list info-notes' }, ...s.notes.map((n) => h('li', {}, n))))] : []),
        shut)
      body.scrollTop = 0
    },
  }
}
