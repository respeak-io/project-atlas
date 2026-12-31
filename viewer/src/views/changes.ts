/** What differs between two captures: a list to go through, and one screen before and after. */
import { moved } from '../../../src/differ.mjs'
import './changes.css'
import { areaDot, button, deviceSwitch, iconButton, nothing, popover, segmented } from '../controls'
import type { Commit, Finding, Mount, Rect, Screen } from '../ctx'
import { KIND_ICON } from '../device'
import { h } from '../dom'
import { askHost, hosted } from '../host'
import { icon } from '../icons'
import { animate, calm, MS } from '../motion'
import { onTheme } from '../theme'
import { ago, bySeverity, causesOf, type Change, changesOf, type Did, type Group, idle, isOpen, joined, leftOut, measures, type Order, overlaid, pairOf, partAt, percent, pickChanges, pickShared, readAt, type Row, type Section, sectionOf, sectionsOf, shape, type SharedPart, shortSha, type Sieve, stepOf, tidied } from './logic'
import { areaName, copy, deviceName, freeKey, picture, plural, thumb, windowOf, within } from './parts'
import { mark as marksOf, type Marks } from './pixels'
import { where } from './where'

type Way = 'slide' | 'side' | 'flip'
/** Longer than this and a press was a look, not a switch: letting go turns it back. */
const HOLD = 280
/** While screens are being compared, the list takes in what was found this often, in milliseconds. */
const OFTEN = 300
/** Between two pictures side by side. */
const GAP = 28
/** What stands over a picture, and the room below it. */
const [OVER, UNDER] = [30, 22]

const NAMES: Record<Group | 'shared' | 'open', string> = { shared: 'On many screens', open: 'Not looked up', worth: 'Worth a look', new: 'New', removed: 'Removed', broken: 'Could not be compared', unknown: 'Not known', barely: 'Barely' }
const HINTS: Partial<typeof NAMES> = { shared: 'A header, a footer or a menu: changed once, seen on each of these screens', open: 'Nobody looked up which commit changed these', barely: 'Under half a percent: a time, a name, a code', unknown: 'The capture broke off before these' }

/** More commits than this are not named in the list one by one. */
const NAMED = 4
const day = (at: string, style: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }) => (Number.isNaN(Date.parse(at)) ? '' : new Date(at).toLocaleString(undefined, style))

/** What is looked at: a line of the list, and the screen it is shown on. Only for a shared part these are two things. */
interface Pick { row: Row; screen: Screen }

/** Stays for as long as the page is open. `way`: for pictures that are high, and for those that are wide. */
const kept = { way: { high: 'side' as Way, wide: 'slide' as Way }, order: null as Order | null, marks: true, left: true, noted: false, facts: false, cut: 50, flips: 0 }

export const mountChanges: Mount = (el, ctx) => {
  const { compared, before } = ctx
  if (!compared || !before) {
    const ask = () => askHost({ what: 'compare' })
    el.append(h('div', { class: 'ch-nil' }, nothing({
      icon: 'compare', title: ctx.why ? 'Nothing compared' : 'Compare with another capture', wrong: !!ctx.why,
      text: ctx.why ?? `${hosted ? 'Pick an earlier one, or the one of another worktree.' : 'Open the viewer with an earlier one beside this one.'} Every screen that looks different is then listed here, before and after, and marked on the map.`,
      actions: hosted ? [button('Choose a capture', ask, { icon: 'compare', primary: true })] : [],
      code: hosted || ctx.why ? undefined : 'atlas view --before <folder>',
    })))
    return { update() {}, destroy() {} }
  }
  const areas = ctx.atlas.areas.map((a) => a.id)
  const olds = new Map(before.screens.map((s) => [s.id, s]))
  /** The commits, the oldest first, when somebody looked which one changed what. */
  const commits = () => compared.diff.commits ?? []
  const read = () => {
    const { diff, outdated, broken } = compared
    if (outdated) return { changes: [], shared: [] }
    return { changes: changesOf(diff, ctx.screen, before, [...broken.keys()]), shared: (diff.shared ?? []).map((x) => ({ ...x, screens: x.screens.filter((id) => ctx.screen(id) && olds.has(id)) })).filter((x) => x.screens.length) }
  }
  let { changes: all, shared } = read()
  const spy = new AbortController()
  let area: string | null = null
  let rows: Row[] = []
  let now: Pick | null = null
  /** The group it was chosen in: a screen is in several when several commits changed it. */
  let section: string | null = null
  /** Of a screen that several commits changed: all of it at once, and not only what this commit did. */
  let whole = false
  let turn = 0
  let flipped = false
  let marks: Marks | null = null
  /** What is drawn of them. */
  let framed: { frames: Rect[]; most: boolean } = { frames: [], most: false }
  /** The stretches of the page with a difference in them, as shares of its height. */
  let bands: readonly [number, number][] = []
  let absent: string | null = null
  /** What there is only while two pictures are compared. */
  let panes: HTMLElement[] = []
  let resize = () => {}
  let repaint = () => {}

  // ---- what is compared ----

  const { before: earlier, after: later } = compared.diff
  const sameDay = new Date(earlier.capturedAt).toDateString() === new Date(later.capturedAt).toDateString()
  const at = (s: typeof earlier, style: Intl.DateTimeFormatOptions) => new Date(s.capturedAt).toLocaleString(undefined, style)
  // Two captures of the same minute: with the seconds, or both would say the same.
  const sameMinute = Math.floor(Date.parse(earlier.capturedAt) / 60_000) === Math.floor(Date.parse(later.capturedAt) / 60_000)
  const when = (s: typeof earlier) => at(s, sameDay ? { timeStyle: sameMinute ? 'medium' : 'short' } : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  /** Two commits say more than two times: they are what somebody chose. */
  const byCommit = !!earlier.commit && !!later.commit && earlier.commit !== later.commit
  /** Beside the count there is room for the days only. */
  const brief = (s: typeof earlier) => (byCommit ? h('code', {}, s.commit!.slice(0, 7)) : sameDay ? when(s) : at(s, { day: 'numeric', month: 'short' }))
  const notes = compared.diff.notes ?? []
  const stamp = (name: string, s: typeof earlier) => [h('dt', {}, name), h('dd', {}, at(s, { dateStyle: 'medium', timeStyle: 'short' }), h('span', {}, [s.branch, s.commit?.slice(0, 8)].filter(Boolean).join(', ')))]

  // ---- the list's frame ----

  const title = h('h2', { class: 'ch-title' })
  const progress = h('p', { class: 'ch-progress', role: 'status' })
  const bar = h('progress', { max: Math.max(1, compared.total), 'aria-label': 'Screens compared' })
  const sums = h('p', { class: 'ch-sums' })
  const about = h('button', { class: 'link ch-stamps', type: 'button', 'data-tip': notes.length ? notes.join('. ') : 'About these two captures' }, notes.length > 0 && icon('triangleAlert', 11), brief(earlier), icon('arrowRight', 11), brief(later))
  // The stamps alone would look like a mistake: twice the same commit, and yet screens differ.
  const uncommitted = !!later.commit && earlier.commit === later.commit
  const aboutBox = h('div', { class: 'ch-about' }, h('dl', {}, ...stamp('Before', earlier), ...stamp('After', later)),
    uncommitted && h('p', {}, 'Both are from the same commit, with changes that were not committed.'), ...notes.map((n) => h('p', { class: 'ch-gap' }, `${n}.`)), sums,
    hosted && button('Compare with another capture', () => (aboutPop.close(), askHost({ what: 'compare' })), { icon: 'compare' }))
  const aboutPop = popover(about, aboutBox)

  const order = segmented<Order>('Order', [{ id: 'commit', name: 'By commit' }, { id: 'size', name: 'By size' }, { id: 'area', name: 'By area' }], (id) => {
    kept.order = id
    sift()
  })
  /** Whoever has the commits came to see what they did. */
  const usual = (): Order => (commits().length ? 'commit' : 'size')
  const ordered = () => (kept.order === 'commit' ? usual() : (kept.order ?? usual()))
  const noted = h('button', { class: 'item', type: 'button', 'aria-pressed': 'false', onclick: () => ((kept.noted = !kept.noted), sift()) }, icon('triangleAlert', 13), h('span', {}, 'With findings'), h('span', { class: 'n' }))
  const areaRow = (id: string | null, name: string) => {
    const n = h('span', { class: 'n' })
    return { id, n, el: h('button', { class: 'item', type: 'button', onclick: () => ((area = id), sift()) }, id ? areaDot(ctx, id) : icon('layers', 12), h('span', {}, name), n) }
  }
  const areaRows = [areaRow(null, 'All areas'), ...ctx.atlas.areas.map((a) => areaRow(a.id, a.name))]
  const filterBtn = iconButton('Order and filter', 'filter', () => {})
  // Alone there is one in the bar.
  const devices = hosted ? deviceSwitch(ctx) : null
  const filterBox = h('div', { class: 'ch-filter' }, order.el, devices?.el, h('div', { role: 'group', 'aria-label': 'Area' }, ...areaRows.map((a) => a.el)), noted)
  const filterPop = popover(filterBtn, filterBox)

  const mini = where(ctx, 150)
  const list = h('div', { class: 'ch-list' })
  const held = h('p', { class: 'ch-held', hidden: true })
  const top = h('div', { class: 'ch-top' },
      h('div', { class: 'ch-top-row' }, title, filterBtn),
      h('div', { class: 'ch-top-row' }, progress, about),
      h('button', { class: 'ch-mini', type: 'button', 'aria-label': 'Show the changes on the map', 'data-tip': 'Show them on the map', onclick: () => ctx.go({ view: 'map', at: now && ctx.screen(now.screen.id) ? now.screen.id : null }) }, mini.el),
      aboutBox, filterBox, compared.total > 0 && bar)
  const side = h('aside', { class: 'ch-side', 'aria-label': 'Changed screens' }, top, list, held)

  // ---- the comparison's frame ----

  const name = h('h2', { class: 'can-copy' })
  const dot = areaDot(ctx, '')
  const spot = h('span', { class: 'ch-in' })
  const kindIcon = h('span', { role: 'img' })
  const nth = h('span', { class: 'n' })
  const [prior, next] = [iconButton('The same on the screen before', 'chevronLeft', () => through(-1), { key: 'P', size: 13 }), iconButton('The same on the next screen', 'chevronRight', () => through(1), { key: 'N', size: 13 })]
  const most = h('span', { class: 'ch-most', hidden: true }, icon('frame', 11), 'Most of this screen changed')
  const place = h('p', { class: 'ch-place' }, dot, spot, kindIcon, prior, nth, next, most)
  const by = h('ul', { class: 'ch-by', 'aria-label': 'What changed it' })
  const WAYS = [
    { id: 'slide', name: 'Slide', icon: 'slide', tip: 'One over the other, with a line to pull' },
    { id: 'side', name: 'Side by side', icon: 'sideBySide', tip: 'Next to each other, scrolled together' },
    { id: 'flip', name: 'Flip', icon: 'layers', tip: 'In the same place, one at a time', key: 'F' },
  ] as const
  const ways = segmented<Way>('How to compare', WAYS, choose)
  const toggle = (name: string, i: Parameters<typeof icon>[0], tip: string, key: string, does: () => void) =>
    h('button', { class: 'btn', type: 'button', 'data-tip': tip, 'data-key': key, 'aria-label': name, onclick: does }, icon(i), h('span', { class: 'l' }, name))
  const marksBtn = toggle('Marks', 'frame', 'Frame what differs', 'M', toggleMarks)
  const leftBtn = toggle('Left out', 'ban', '', 'L', toggleLeft)
  const jump = iconButton('Next difference', 'arrowDown', nextDifference, { key: 'D' })
  const infoBtn = iconButton('What is known about it', 'info', toggleFacts, { key: 'I' })
  const openBtn = iconButton('Open large', 'expand', enlarge, { key: 'Enter' })
  const back = iconButton('All changes', 'chevronLeft', () => ctx.go({ at: null }), { size: 17 })
  back.classList.add('ch-back')
  const stage = h('div', { class: 'ch-stage' })
  const facts = h('aside', { class: 'ch-facts can-copy', 'aria-label': 'Known about this screen', tabindex: '0' })
  const main = h('section', { class: 'ch-main', 'aria-label': 'Before and after' },
    h('header', { class: 'ch-head' }, back, h('div', { class: 'ch-name' }, name, place), h('div', { class: 'ch-does' }, h('div', { class: 'ch-join' }, marksBtn, jump), leftBtn, ways.el, infoBtn, openBtn)), by,
    h('div', { class: 'ch-body' }, stage, facts))
  const none = h('div', { class: 'ch-nil', hidden: true })
  const root = h('div', { class: 'ch' }, h('h1', { class: 'unseen' }, 'Changes'), side, main, none)
  el.append(root)

  // ---- the list ----

  const narrow = matchMedia('(max-width: 719px)')
  const addressOf = ({ row, screen }: Pick) => (row.part ? partAt(screen.id, row.part.key) : row.id)
  const alike = (a: Pick | null, b: Pick | null) => a?.row.id === b?.row.id && a?.screen.id === b?.screen.id
  /** A line, on the screen `id` where it has that one. On another device the same screen there will do. */
  function pickOf(row: Row, id: string | null): Pick {
    if (row.change) return { row, screen: row.change.screen }
    const { screens } = row.part
    const twin = ctx.screen(id)?.screen
    const on = [id, screens.find((x) => ctx.screen(x)!.screen === twin)].find((x) => x && screens.includes(x))
    // Best is a screen on which nothing else differs.
    return { row, screen: ctx.screen(on ?? screens.find((x) => !all.some((c) => c.id === x)) ?? screens[0])! }
  }
  /** What the address names, also when the filters hide it. A screen on which only a shared part differs leads to that part. */
  function named(): Pick | null {
    const c = all.find((x) => x.id === ctx.state.at)
    const { id, part: key } = readAt(ctx.state.at)
    const part = !c && joined(shared).find((p) => (key === null ? p.screens.includes(id ?? '') : p.key === key))
    if (!c && !part) return null
    const which = c ? c.id : `/${(part as SharedPart).key}`
    const its = rows.filter((r) => r.id === which)
    // On each device another commit may have changed the part.
    const there = its.filter((r) => !r.part || r.part.screens.includes(id ?? ''))
    const row = [there, its].flatMap((x) => x.find((r) => r.section === section) ?? x[0] ?? [])[0]
    return pickOf(row ?? (c ? { id: which, section: '', change: c } : { id: which, section: '', part: part as SharedPart }), id)
  }
  /** Otherwise it is the first in the list. */
  const chosen = () => named() ?? (rows[0] && !compared.waiting(readAt(ctx.state.at).id) ? pickOf(rows[0], null) : null)
  /** A filter of this view was changed: whoever chose before starts at the top of what is left. */
  function sift() {
    fill()
    if (now && rows.some((r) => r.id === now!.row.id)) {
      if (ctx.state.at) ctx.note(addressOf(now))
      return
    }
    ctx.note(null)
    open(chosen())
  }
  function unsift() {
    area = null
    kept.noted = false
    ctx.go({ device: null })
    sift()
  }

  const sieve = (of: ReturnType<typeof read>) => {
    const hits = ctx.hits(ctx.state.q)
    const p: Sieve = { area, device: ctx.state.device, among: hits && new Set(hits.map((x) => x.screen.id)), noted: kept.noted ? (id) => ctx.findings(id).length > 0 : null, order: ordered() }
    const [some, parts] = [pickChanges(of.changes, p, areas), pickShared(of.shared, p, ctx.screen)]
    const sections = sectionsOf(some.rows, parts.shared, commits(), p.order)
    return { sections, rows: sections.flatMap((s) => s.rows), total: some.total + parts.total, count: (area: string) => (some.counts.get(area) ?? 0) + (parts.counts.get(area) ?? 0) }
  }

  /** `found`: nobody asked, there is only more to show. What is being looked at stays, and stays in place. */
  function fill(found = false) {
    const got = sieve({ changes: all, shared })
    rows = got.rows
    sum(got.count, got.total)

    const items: HTMLElement[] = []
    const what = [ctx.state.device && deviceName(ctx, ctx.state.device), area && areaName(ctx, area), kept.noted && 'with findings'].filter(Boolean).join(', ')
    if (what) items.push(only(what))
    for (const s of got.sections) items.push(...heading(s), ...s.rows.map((r) => built(keyOf(r), () => item(r))))
    const rest = ordered() === 'commit' && !what && !ctx.state.q ? idle(all, shared, commits()) : []
    if (rest.length) items.push(built(`idle ${rest.length}`, () => h('details', { class: 'ch-idle' }, h('summary', {}, `${plural(rest.length, 'commit')} changed no screen`), h('ul', {}, ...rest.map(told)))))
    if (!rows.length && !compared!.outdated) items.push(h('p', { class: 'ch-none' }, all.length || shared.length ? 'Nothing with this choice. ' : compared!.running ? 'No change so far.' : '', all.length || shared.length ? h('button', { class: 'link', type: 'button', onclick: unsift }, 'Show all') : ''))
    const stays = found && list.scrollTop > 0 ? [...list.querySelectorAll<HTMLElement>('.ch-item')].find((x) => x.offsetTop + x.offsetHeight > list.scrollTop) : undefined
    const was = stays?.offsetTop ?? 0
    put(items)
    list.dataset.order = ordered()
    if (stays) list.scrollTop += stays.offsetTop - was
    empty()
    const to = chosen()
    const still = now && (all.some((c) => c.id === now!.row.id) || shared.some((p) => `/${p.key}` === now!.row.id))
    // Unasked, only what the address names takes the place of another one.
    if (!still || (!alike(to, now) && (!found || !!named()))) return open(to)
    const old = now!
    now = to && alike(to, now) && (!section || to.row.section === section) ? to : renewed(old)
    section = now.row.section
    // Another part turned out to be shared: it is framed no more.
    if (String(now.row.change?.parts ?? '') !== String(old.row.change?.parts ?? '')) {
      const top = panes[0]?.scrollTop ?? 0
      marks = null
      show()
      for (const p of panes) p.scrollTop = top
    } else tell()
    mark(!found)
  }
  /** The same line on the same screen, as it is known now. */
  function renewed({ row, screen }: Pick): Pick {
    const its = rows.filter((r) => r.id === row.id)
    const one = its.find((r) => r.section === row.section) ?? its[0]
    return one ? pickOf(one, screen.id) : { row, screen }
  }

  /** Rows are built once: a new one would load its picture again, and take a press away that has begun on the old one. */
  const parts = new Map<string, HTMLElement>()
  const built = (key: string, make: () => HTMLElement) => parts.get(key) ?? parts.set(key, make()).get(key)!
  const keyOf = (r: Row) => `${r.section} ${r.id} ${r.part ? `${r.part.screens.join()} ${r.part.changed}` : `${r.change.state} ${r.change.changed}`}`
  /** A commit's subject on one line. The rest of it is in its tip, and in the head of the comparison. */
  const told = (c: Commit) => h('li', { 'data-tip': [c.subject, c.author, day(c.at)].filter(Boolean).join(', ') }, c.subject)
  /** What a group is about, and how much is in it. */
  function heading({ id, about, rows }: Section): HTMLElement[] {
    const n = h('span', { class: 'n' })
    const el = built(`# ${id}`, () => {
      if (typeof about === 'string') return h('h3', { 'data-tip': HINTS[about] }, NAMES[about], n)
      if ('area' in about) return h('h3', {}, areaDot(ctx, about.area), areaName(ctx, about.area), n)
      const [c, ...more] = about.commits
      if (more.length) return h('h3', { 'data-tip': 'Nobody captured the app in between, or it did not start' }, `One of ${about.commits.length} commits`, n)
      return h('h3', { class: 'ch-commit', 'data-tip': [c.subject, day(c.at)].filter(Boolean).join(', ') }, h('span', { class: 'ch-in' }, c.subject), n, h('span', { class: 'ch-who' }, [c.author, ago(c.at)].filter(Boolean).join(', ')))
    })
    el.querySelector('.n')!.textContent = String(rows.length)
    if (typeof about === 'string' || 'area' in about || about.commits.length < 2) return [el]
    const { commits } = about
    const some = commits.length > NAMED ? commits.slice(0, NAMED - 1) : commits
    return [el, built(`? ${id}`, () => h('ul', { class: 'ch-of' }, ...some.map(told), some.length < commits.length && h('li', { 'data-tip': commits.slice(some.length).map((c) => c.subject).join(', ') }, `and ${commits.length - some.length} more`)))]
  }
  const only = (text: string) => {
    const el = built('only', () => h('p', { class: 'ch-only' }, h('span', {}), h('button', { class: 'link', type: 'button', onclick: unsift }, 'Show all')))
    el.firstElementChild!.textContent = `Only ${text}`
    return el
  }
  function put(items: HTMLElement[]) {
    items.forEach((x, i) => list.children[i] !== x && list.insertBefore(x, list.children[i] ?? null))
    while (list.children.length > items.length) list.lastElementChild!.remove()
  }

  /** The two captures in one sentence, and how much each filter would leave. */
  function sum(countIn: (area: string) => number, total: number) {
    const { diff, outdated, running, done } = compared!
    const { device } = ctx.state
    const on = <T extends { id: string }>(x: readonly T[]) => (device ? x.filter((s) => ctx.screen(s.id)?.device === device) : x)
    const same = on(diff.screens.filter((s) => s.state === 'same'))
    const differ = all.filter((c) => c.state !== 'unknown' && c.state !== 'broken' && (!device || c.screen.device === device)).length
    const parts = joined(device ? shared.filter((p) => p.device === device) : shared).length
    const differs = (n: number, what: string) => `${plural(n, what)} ${n === 1 ? 'differs' : 'differ'}${running ? ' so far' : ''}`
    title.replaceChildren(outdated ? 'No result' : parts && !differ ? differs(parts, 'shared part') : differs(differ, 'screen'), ...(parts && differ ? [' ', h('span', {}, `and ${plural(parts, 'shared part')}`)] : []))
    // Those with a changed footer are not the same, only the rest of them is.
    const rest = same.some((s) => s.parts?.length) ? 'otherwise the same' : `${same.length === 1 ? 'is' : 'are'} the same`
    progress.textContent = outdated ? 'Not compared' : running ? `Comparing ${done} of ${compared!.total}` : `${same.length} ${rest}`
    const n = (s: Change['state']) => all.filter((c) => c.state === s).length
    const but = same.filter((s) => s.ignored).length
    sums.textContent = [`${plural(n('changed'), 'screen')} changed`, parts && `${plural(parts, 'shared part')} changed`, n('new') && `${n('new')} new`, n('removed') && `${n('removed')} removed`, n('broken') && `${n('broken')} could not be compared`,
      n('unknown') && `${n('unknown')} not known, because the capture broke off there`, `${same.length} ${rest.replace(/^(is|are) /, '')}${but ? ` (${but} of them except for times, codes and the like)` : ''}`].filter(Boolean).join(', ')
    order.el.querySelector<HTMLElement>('[data-id=commit]')!.hidden = !commits().length
    order.set(ordered())
    devices?.update()
    for (const { id, n, el } of areaRows) {
      const count = id ? countIn(id) : total
      n.textContent = String(count)
      el.disabled = !count && area !== id
      if (area === id) el.setAttribute('aria-current', 'true')
      else el.removeAttribute('aria-current')
    }
    const known = all.filter((c) => ctx.findings(c.id).length).length
    noted.hidden = !known
    noted.lastElementChild!.textContent = String(known)
    noted.setAttribute('aria-pressed', String(kept.noted))
    filterBtn.setAttribute('aria-pressed', String(!!area || !!device || kept.noted || ordered() !== usual()))
    chart()
  }
  const chart = () => top.clientWidth > 0 && mini.draw({ w: top.clientWidth - 2 * parseFloat(getComputedStyle(top).paddingLeft), device: ctx.state.device, marked: new Set(all.filter((c) => c.state === 'changed' || c.state === 'new').map((c) => c.id)), at: now?.screen.id ?? null })

  /** Instead of everything, when there is nothing to choose from and nothing to wait for. */
  function empty() {
    const { outdated, running, diff } = compared!
    const nil = outdated || (!all.length && !shared.length && !running)
    none.hidden = !nil
    side.hidden = main.hidden = nil
    if (!nil) return
    const but = diff.screens.filter((s) => s.ignored).length
    const again = hosted ? [button('Compare with another capture', () => askHost({ what: 'compare' }), { icon: 'compare' })] : []
    none.replaceChildren(outdated
      ? nothing({ icon: 'refreshCw', wrong: true, title: 'Captured again meanwhile', text: 'One of the two captures was replaced while they were compared, so there is no result.', actions: [button('Load the new one', () => location.reload(), { icon: 'refreshCw', primary: true })] })
      : nothing({ icon: 'check', title: 'Nothing changed', text: `All ${plural(diff.screens.length, 'screen')} look the same in ${when(earlier) === when(later) ? 'both captures' : `the capture of ${when(earlier)} and in the one of ${when(later)}`}${but ? `, apart from times, codes and the like on ${but}` : ''}.`, actions: again }))
  }

  // ---- while it is being compared ----

  let over = false
  let soon = 0
  /** Something was found. Not under the pointer, though: there the list waits until it is gone. */
  function live() {
    soon = 0
    const { done, total, running, outdated } = compared!
    bar.value = done
    bar.classList.toggle('is-done', !running)
    const found = read()
    const more = sieve(found).rows.length - rows.length
    held.hidden = !over || !rows.length || more <= 0 || outdated
    if (over && rows.length && now && !outdated) {
      progress.textContent = running ? `Comparing ${done} of ${total}` : `Compared ${plural(total, 'screen')}`
      return void (held.textContent = `${more} more. Move the pointer off the list to see ${more === 1 ? 'it' : 'them'}.`)
    }
    ;({ changes: all, shared } = found)
    if (outdated) now = null
    fill(true)
  }
  // A finger is only there while it presses, and then nothing may move either.
  list.addEventListener('pointerenter', () => (over = true))
  for (const gone of ['pointerleave', 'pointercancel']) list.addEventListener(gone, () => ((over = false), compared.total > 0 && !soon && live()))

  const much = (changed: number) => [h('span', {}, percent(changed)), h('i', { style: { transform: `scaleX(${Math.min(1, Math.max(0.06, Math.sqrt(changed / 36))).toFixed(3)})` } })]
  const kindOf = (device: string) => h('span', { role: 'img', 'aria-label': deviceName(ctx, device) }, icon(KIND_ICON[ctx.kind(device)], 11))
  // A line that is built once may know an older state of things than the list.
  const line = (row: Row, cls: string, ...inside: Parameters<typeof h>[2][]) =>
    h('button', { class: `ch-item${cls}`, type: 'button', 'data-id': row.id, 'data-in': row.section, onclick: () => pick(rows.find((r) => r.id === row.id && r.section === row.section) ?? row) }, ...inside)

  function item(row: Row) {
    if (row.part) {
      const { name, screens, changed } = row.part
      const devices = [...new Set(screens.map((id) => ctx.screen(id)!.device))]
      return line(row, ' is-part', h('span', { class: 'ch-pic' }, sketch(row.part)),
        h('span', { class: 'ch-item-text' }, h('b', {}, name), h('span', {}, h('span', { class: 'ch-in' }, `on ${plural(screens.length, 'screen')}`), ...devices.map(kindOf))),
        h('span', { class: 'ch-much' }, ...much(changed)))
    }
    const c = row.change
    const s = c.screen
    const known = ctx.findings(c.id)
    const open = known.filter(isOpen).length
    const old = c.state === 'removed' || !ctx.screen(c.id)
    const did = stepOf(c, row.section, commits())
    const seen = did && (did.now ?? did.was)
    const state = !did ? c.state : !did.was ? 'new' : !did.now ? 'removed' : 'step'
    return line(row, '',
      h('span', { class: `ch-pic is-${ctx.kind(s.device)}` }, seen ? thumb(ctx, seen, ctx.url(seen.thumb)) : thumb(ctx, s, old ? ctx.beforeUrl(s.thumb) : ctx.url(s.thumb))),
      h('span', { class: 'ch-item-text' }, h('b', {}, s.title),
        h('span', {}, areaDot(ctx, s.area), h('span', { class: 'ch-in' }, areaName(ctx, s.area)), kindOf(s.device),
          known.length > 0 && h('span', { class: `ch-known${open ? ' is-open' : ''}`, 'data-tip': `${plural(known.length, 'finding')}, ${open} not fixed` }, icon('triangleAlert', 11), String(known.length)))),
      h('span', { class: `ch-much is-${state}` }, ...(state === 'changed' ? much(c.changed) : state === 'step' ? ['changed'] : state === 'new' ? ['new'] : state === 'removed' ? ['removed'] : [])))
  }

  /** Where on a page it lies: a footer cut out would be a grey line at this size. */
  function sketch({ key, screens }: SharedPart) {
    const s = screens.map((id) => ctx.screen(id)!).find((s) => s.parts?.some((p) => p.key === key))
    const box = s?.parts?.find((p) => p.key === key)
    const el = h('span', { class: 'ch-sketch' })
    if (!s || !box) return el
    const [w, hi] = [Math.max(14, (box.w / s.size.w) * 100), Math.max(22, (box.h / s.size.h) * 100)]
    const from = (at: number, own: number, all: number, seen: number) => (own < all ? (at / (all - own)) * (100 - seen) : 0)
    el.append(h('i', { style: { left: `${from(box.x, box.w, s.size.w, w)}%`, top: `${from(box.y, box.h, s.size.h, hi)}%`, width: `${w}%`, height: `${hi}%` } }))
    return el
  }

  function mark(reveal = true) {
    const i = rows.findIndex((r) => r.id === now?.row.id && r.section === now.row.section)
    const { part } = now?.row ?? {}
    root.classList.toggle('is-open', !!ctx.state.at && alike(named(), now))
    const past = history()
    place.hidden = !now
    if (now) {
      const { screen: s } = now
      dot.style.setProperty('--hue', String(ctx.hue(s.area)))
      spot.textContent = part ? s.title : [areaName(ctx, s.area), s.group].filter(Boolean).join(' › ')
      if (part) {
        kindIcon.setAttribute('aria-label', deviceName(ctx, s.device))
        kindIcon.replaceChildren(icon(KIND_ICON[ctx.kind(s.device)], 12))
        nth.textContent = `${part.screens.indexOf(s.id) + 1} of ${plural(part.screens.length, 'screen')}`
      } else if (past.length > 1) nth.textContent = `change ${past.length - past.indexOf(now.row.section)} of ${past.length}`
      else nth.textContent = i < 0 ? 'not in the list' : `${i + 1} of ${rows.length}`
    }
    kindIcon.hidden = !part
    prior.hidden = next.hidden = part ? part.screens.length < 2 : past.length < 2
    const [to, from] = part ? ['The same on the next screen', 'The same on the screen before'] : ['What changed it next', 'What changed it before that']
    for (const [b, tip] of [[next, to], [prior, from]] as const) {
      b.dataset.tip = tip
      b.setAttribute('aria-label', tip)
    }
    // A shared part goes round, a history has ends.
    prior.disabled = !part && past.at(-1) === now?.row.section
    next.disabled = !part && past[0] === now?.row.section
    for (const b of list.querySelectorAll<HTMLElement>('.ch-item')) {
      const same = b.dataset.id === now?.row.id
      const on = same && b.dataset.in === now?.row.section
      if (on) b.setAttribute('aria-current', 'true')
      else b.removeAttribute('aria-current')
      b.classList.toggle('is-also', same && !on)
      if (on && reveal) b.scrollIntoView({ block: 'nearest' })
    }
  }

  /** Which commits changed what is shown, and what else did on this screen. */
  function tell() {
    const did = step()
    const causes = now ? causesOf((now.row.part ?? now.row.change).by, commits()) : []
    by.replaceChildren(...(now ? [...(did ? causes.filter((c) => sectionOf(c) === now!.row.section) : causes).map(cause), scope(now, causes.length), also(now)] : []).filter((x) => !!x))
    by.hidden = !by.childElementCount
    by.scrollTop = 0
  }
  /** The commits that changed this screen, the newest first, while it is looked at under one of them. */
  function history(): string[] {
    const c = now?.row.change
    if (!c || !stepOf(c, now!.row.section, commits())) return []
    return causesOf(c.by, commits()).map(sectionOf)
  }
  /** What is shown when it is what one commit did. */
  const step = (): Did | undefined => (now?.row.change && !whole ? stepOf(now.row.change, now.row.section, commits()) : undefined)
  /** With several commits there are two things to see: what this one did, and what came of all of them. */
  function scope({ row }: Pick, n: number): HTMLElement | false {
    if (n < 2 || row.change?.state !== 'changed' || !stepOf(row.change, row.section, commits())) return false
    const flip = () => {
      whole = !whole
      afresh()
    }
    return h('li', { class: 'ch-also' }, whole ? `Shown is what all ${n} did together. ` : 'Shown is only what this one did. ', h('button', { class: 'link', type: 'button', onclick: flip }, whole ? 'Only this commit' : `All ${n} together`))
  }
  function cause(of: Commit[]): HTMLElement {
    if (of.length > 1) return h('li', {}, icon('gitCommit', 13), h('div', {}, `One of these ${of.length} commits:`, h('ul', {}, ...of.map((c) => h('li', {}, ...words(c))))))
    return h('li', {}, icon('gitCommit', 13), h('div', {}, ...words(of[0])))
  }
  const words = (c: Commit) => [h('b', { class: 'can-copy' }, c.subject), ' ', h('span', { class: 'ch-when' }, [c.author, day(c.at)].filter(Boolean).join(', '), c.author || c.at ? ' ' : '', number(c.sha))]
  function number(sha: string) {
    const said = h('span', { class: 'unseen', role: 'status' })
    const sign = h('span', {}, icon('copy', 11))
    let back = 0
    return h('button', { class: 'link ch-sha', type: 'button', 'data-tip': 'Copy the number of this commit', onclick: async () => {
      const ok = await copy(sha)
      sign.replaceChildren(icon(ok ? 'check' : 'triangleAlert', 11))
      said.textContent = ok ? 'Copied' : 'It could not be copied'
      clearTimeout(back)
      back = window.setTimeout(() => (sign.replaceChildren(icon('copy', 11)), (said.textContent = '')), 1600)
    } }, h('code', {}, shortSha(sha)), sign, said)
  }
  function also({ row, screen }: Pick): HTMLElement | false {
    const lead = (text: string, to: string) => h('button', { class: 'link', type: 'button', onclick: () => ((section = null), ctx.go({ at: to })) }, text)
    if (row.part) return all.some((c) => c.id === screen.id && c.state === 'changed') && h('li', { class: 'ch-also' }, 'Also changed: ', lead('the rest of this screen', screen.id))
    // Under one commit only what that one changed: the others have an entry of their own for it.
    const its = shared.filter((p) => p.screens.includes(screen.id) && (!step() || causesOf(p.by, commits()).some((c) => sectionOf(c) === row.section)))
    const parts = joined(shared).filter((p) => its.some((x) => x.key === p.key))
    return parts.length > 0 && h('li', { class: 'ch-also' }, 'Also changed: ', ...parts.flatMap((p, i) => [i ? ', ' : '', lead(`${p.name}, on ${plural(p.screens.length, 'screen')}`, partAt(screen.id, p.key))]))
  }

  function goTo(to: Pick) {
    section = to.row.section
    ctx.note(addressOf(to))
    open(to)
  }
  function go(by: number) {
    const to = rows[rows.findIndex((r) => r.id === now?.row.id && r.section === now.row.section) + by]
    if (to) goTo(pickOf(to, null))
  }
  /** A shared part: to the next screen that has it, and from the last to the first. */
  function through(by: number) {
    const { row, screen } = now ?? {}
    if (row?.change) {
      const past = history()
      const to = rows.find((r) => r.id === row.id && r.section === past[past.indexOf(row.section) - by])
      return void (to && goTo(pickOf(to, null)))
    }
    if (!row?.part) return
    const { screens } = row.part
    goTo(pickOf(row, screens.at((screens.indexOf(screen!.id) + by) % screens.length)!))
  }

  /** From the list. Where the comparison covers the list, Back returns to it. */
  function pick(row: Row) {
    const to = pickOf(row, null)
    section = row.section
    if (narrow.matches) return ctx.go({ at: addressOf(to) })
    goTo(to)
  }

  // ---- the comparison ----

  const high = ({ screen: s }: Pick) => (s.size.w < (ctx.atlas.devices[s.device]?.height ?? 0) ? 'high' : 'wide')
  const wayOf = (p: Pick) => kept.way[high(p)]
  /** Whether there are two pictures to look at. */
  const isPair = () => {
    const did = step()
    return !!now && (did ? !!did.was && !!did.now : !!now.row.part || now.row.change.state === 'changed')
  }

  function open(to: Pick | null) {
    if (to?.row.id !== now?.row.id) whole = false
    now = to
    section = to?.row.section ?? null
    afresh()
  }
  function afresh() {
    // A key still held down was pressed for the picture that is gone.
    pressed = 0
    flipped = false
    marks = null
    framed = { frames: [], most: false }
    bands = []
    mark()
    chart()
    show(true)
  }

  function choose(w: Way) {
    if (now) kept.way[high(now)] = w
    pressed = 0
    flipped = false
    const top = panes[0]?.scrollTop ?? 0
    show()
    if (!now?.row.part) for (const p of panes) p.scrollTop = top
  }

  function toggleMarks() {
    kept.marks = !kept.marks
    repaint()
  }
  function toggleLeft() {
    kept.left = !kept.left
    repaint()
  }
  function toggleFacts() {
    kept.facts = !kept.facts
    dress()
  }
  function enlarge() {
    if (now && ctx.screen(now.screen.id)) ctx.open(now.screen.id)
  }

  function dress() {
    const two = isPair()
    if (now) ways.set(wayOf(now))
    ways.el.hidden = marksBtn.hidden = !two
    marksBtn.setAttribute('aria-pressed', String(kept.marks))
    leftBtn.setAttribute('aria-pressed', String(kept.left))
    marksBtn.disabled = !framed.frames.length
    most.hidden = !two || !framed.most
    jump.hidden = !two || !bands.length || !longer()
    openBtn.disabled = !now || !ctx.screen(now.screen.id)
    infoBtn.hidden = !facts.childElementCount
    infoBtn.setAttribute('aria-pressed', String(kept.facts))
    facts.hidden = infoBtn.hidden || !kept.facts
  }
  const longer = () => !!panes[0] && panes[0].scrollHeight > panes[0].clientHeight + 4

  function show(another = false) {
    const mine = ++turn
    const c = now?.row.change ?? null
    resize = repaint = () => {}
    panes = []
    stage.replaceChildren()
    name.textContent = now?.row.part?.name ?? c?.screen.title ?? ''
    known(c)
    tell()
    const did = step()
    const old = !isPair() ? undefined : did ? did.was! : olds.get(now!.screen.id)
    const left = now && old ? leftOut(old, did?.now ?? now.screen) : { boxes: [], places: 0 }
    leftBtn.hidden = !left.places
    leftBtn.dataset.tip = `${plural(left.places, 'area')} left out: times, codes and the like differ in every capture`
    dress()
    const waiting = compared!.waiting(readAt(ctx.state.at).id)
    if (!now) return void (compared!.running && stage.append(nothing({ icon: 'compare', title: waiting ? 'Comparing this screen' : 'Comparing', text: waiting ? 'It is next.' : 'The first screen that differs will be shown here.' })))
    if (old) two(did?.now ?? now.screen, old, mine, !!did)
    else if (did) alone(did)
    else if (c) one(c)
    resize()
    repaint()
    if (another) void animate(stage, [{ opacity: 0.25 }, { opacity: 1 }], { ms: MS.view })
  }

  /** A picture in the frame of its device: `inside` scrolls, `over` lies on it and does not. */
  function pane(s: Screen, name: HTMLElement[], inside: HTMLElement, more: (HTMLElement | false)[] = []) {
    const scroll = h('div', { class: 'ch-scroll', tabindex: '0', role: 'region', 'aria-label': name.map((x) => x.textContent).join(' ') }, inside)
    scroll.addEventListener('scroll', () => {
      for (const p of panes) if (p !== scroll && p.scrollTop !== scroll.scrollTop) p.scrollTop = scroll.scrollTop
      look()
    }, { passive: true })
    panes.push(scroll)
    return h('figure', { class: `ch-pane is-${ctx.kind(s.device)}` }, h('figcaption', {}, ...name), h('div', { class: 'ch-win' }, scroll, ...more))
  }
  /** The pictures of a commit: when they were taken says nothing, they were taken for this. */
  const around = () => ['Before', 'After'].map((name) => h('span', { class: 'ch-tag' }, h('b', {}, name), ' this commit'))
  const tag = (name: string, s: typeof earlier) => h('span', { class: 'ch-tag' }, h('b', {}, name), ' ', byCommit ? h('code', {}, s.commit!.slice(0, 7)) : when(s))

  /** As large as the stage allows, with the shape of the window; a longer page scrolls in it. */
  function sizes(s: Screen, full: { w: number; h: number }, win: { w: number; h: number }, count: number) {
    const says = stage.querySelector<HTMLElement>('.ch-why')?.offsetHeight ?? 0
    const [w, hi] = [stage.clientWidth - 48 - (win.h < full.h ? 14 : 0), stage.clientHeight - says - OVER - UNDER]
    const k = Math.min(1, (w - (count - 1) * GAP) / count / full.w, hi / Math.min(win.h, full.h))
    // Where the width decides, more of a desktop's page fits below; a phone keeps its shape.
    const seen = /phone|tablet/.test(ctx.kind(s.device)) ? win.h : full.h
    for (const x of stage.querySelectorAll<HTMLElement>('.ch-win')) Object.assign(x.style, { width: `${Math.round(full.w * k)}px`, height: `${Math.round(Math.min(hi, seen * k))}px` })
    for (const x of stage.querySelectorAll<HTMLElement>('.ch-full')) x.style.height = `${full.h * k}px`
    look()
  }

  let look = () => {}
  /** The whole page at a glance, beside it: where on it something differs, and what of it is seen. Can be pulled. */
  function ruler() {
    const seen = h('i', { class: 'ch-seen' })
    const ticks = h('div', {})
    const el = h('div', { class: 'ch-ruler', 'aria-hidden': 'true', hidden: true }, seen, ticks)
    look = () => {
      const p = panes[0]
      if (!p) return
      el.hidden = !longer()
      Object.assign(seen.style, { height: `${(p.clientHeight / p.scrollHeight) * 100}%`, top: `${(p.scrollTop / p.scrollHeight) * 100}%` })
    }
    const to = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      const p = panes[0]
      p.scrollTop = ((e.clientY - r.top) / r.height) * p.scrollHeight - p.clientHeight / 2
    }
    el.addEventListener('pointerdown', (e) => !e.button && (el.setPointerCapture(e.pointerId), to(e), e.preventDefault()))
    el.addEventListener('pointermove', (e) => el.hasPointerCapture(e.pointerId) && to(e))
    return { el, ticks }
  }

  function two(s: Screen, old: Screen, mine: number, ofCommit: boolean) {
    const wasUrl = ofCommit ? ctx.url : ctx.beforeUrl
    const [a, b] = [
      picture(wasUrl(old.thumb), wasUrl(old.shot), `${s.title}, before`),
      picture(ctx.url(s.thumb), ctx.url(s.shot), `${s.title}, after`),
    ]
    const { part, change } = now!.row
    const boxes = part ? pairOf(old, s, part.key) : []
    // Both pictures lie so that the part is at the same height in them, whatever the page above it became.
    const head = Math.max(0, ...boxes.map((r) => r?.y ?? 0))
    const lift = [0, 1].map((i) => (boxes[i] ? head - boxes[i].y : 0))
    const full = { w: Math.max(old.size.w, s.size.w), h: Math.max(lift[0] + old.size.h, lift[1] + s.size.h) }
    const win = { w: full.w, h: Math.max(windowOf(ctx, old).h, windowOf(ctx, s).h) }
    const share = (n: number, of: number) => `${(n / of) * 100}%`
    const lines = moved(old, s)
    const sheets = [a, b].map((p, i) => {
      const { size, varies: own = [] } = [old, s][i]
      const varies = [...own, ...lines[i]]
      // Each picture has its own: after a text that got longer they lie elsewhere.
      return h('div', { class: `ch-sheet is-${i ? 'after' : 'before'}`, style: { top: share(lift[i], full.h), width: share(size.w, full.w), height: share(size.h, full.h) } }, p.el,
        varies.length > 0 && h('div', { class: 'ch-left', style: { 'clip-path': shape(varies, size) } }))
    })
    const w = wayOf(now!)
    const tags = ofCommit ? around() : [tag('Before', earlier), tag('After', later)]
    // Each picture has its own frames too: a header that got higher moved what is below it.
    const nets = ['before', 'after'].map((x) => h('div', { class: `ch-marks is-${x}` }))
    const sheet = (...of: number[]) => h('div', { class: 'ch-full' }, ...of.map((i) => sheets[i]), ...of.map((i) => nets[i]))
    const { el: rule, ticks } = ruler()
    if (w === 'side') stage.append(h('div', { class: 'ch-pair' }, ...tags.map((x, i) => pane(s, [x], sheet(i))), rule))
    else {
      const one = pane(s, tags, sheet(1, 0))
      one.classList.add(`is-${w}`)
      stage.append(h('div', { class: 'ch-pair' }, one, rule))
      const box = boxes[1] ?? boxes[0]
      if (w === 'slide') slider(one, box && [(box.x / full.w) * 100, ((box.x + box.w) / full.w) * 100])
      else flip(one, tags)
    }

    resize = () => {
      sizes(s, full, win, w === 'side' ? 2 : 1)
      if (part) toPart()
      dress()
    }
    repaint = () => {
      dress()
      for (const x of stage.querySelectorAll<HTMLElement>('.ch-left')) x.hidden = !kept.left
      for (const x of stage.querySelectorAll<HTMLElement>('.ch-marks')) x.hidden = !kept.marks
      without(absent)
    }
    /** `frames`: of each picture, in shares of the page. */
    const draw = (frames: readonly Rect[][]) => {
      nets.forEach((x, i) => x.replaceChildren(...frames[i].map((r) => h('i', { style: { left: share(r.x, 1), top: share(r.y, 1), width: share(r.w, 1), height: share(r.h, 1) } }))))
      ticks.replaceChildren(...bands.map(([x, y]) => h('i', { style: { top: share(x, 1), height: share(y - x, 1) } })))
      repaint()
    }
    if (part) {
      const frames = boxes.map((r) => (r ? [{ x: r.x / full.w, y: head / full.h, w: r.w / full.w, h: r.h / full.h }] : []))
      framed = { frames: frames.flat(), most: false }
      bands = framed.frames.length ? [[head / full.h, Math.max(...framed.frames.map((r) => r.y + r.h))]] : []
      draw(frames)
      return ahead()
    }
    const others = [...(s.parts ?? []), ...(old.parts ?? [])].map((p) => p.key).filter((k) => !change?.parts?.includes(k))
    const lay = overlaid(old, s, change?.parts, [...new Set(others)])
    const spread = () => {
      framed = tidied(marks?.frames ?? [], lay.size)
      const from = (i: number, y: number) => lay.home(i, y * lay.size.h) / full.h
      bands = (marks?.bands ?? []).map(([x, y]) => [from(1, x), from(1, y)])
      draw([0, 1].map((i) => framed.frames.map((r) => ({ ...r, y: from(i, r.y), h: from(i, r.y + r.h) - from(i, r.y) }))))
    }
    if (marks) return spread()
    void Promise.all([a.ready, b.ready]).then(async ([x, y]) => {
      const pics = x && y && mine === turn ? [x, y].map((p, i) => roomy(p, [old, s][i].size.w, lay.gaps[i])) : null
      const got = pics && (await marksOf(pics[0], pics[1], { css: [old.size.w, s.size.w], varies: lay.boxes, off: () => mine !== turn }))
      if (mine !== turn) return
      marks = got
      spread()
      // What differs further down would look like nothing at all.
      const p = panes[0]
      const first = bands[0]
      if (first && !p.scrollTop && first[0] * p.scrollHeight > p.clientHeight * 0.8) nextDifference()
      ahead()
    })
  }

  /** The picture with room in it, for `mark`: half as large as it says it is, which is what gets measured. */
  function roomy(pic: HTMLImageElement, wide: number, gaps: ReturnType<typeof overlaid>['gaps'][0]): HTMLImageElement {
    if (!gaps.length) return pic
    const [w, hi, k] = [pic.naturalWidth, pic.naturalHeight, pic.naturalWidth / wide]
    const more = Math.round(gaps.reduce((n, g) => n + g.by, 0) * k)
    const c = h('canvas', { width: Math.ceil(w / 2), height: Math.ceil((hi + more) / 2) })
    const g = c.getContext('2d')
    if (!g) return pic
    g.imageSmoothingQuality = 'high'
    let [from, down] = [0, 0]
    for (const { at, by } of [...[...gaps].sort((a, b) => a.at - b.at), { at: hi / k, by: 0 }]) {
      const to = Math.min(hi, Math.round(at * k))
      if (to > from) g.drawImage(pic, 0, from, w, to - from, 0, (from + down) / 2, w / 2, (to - from) / 2)
      from = to
      down += Math.round(by * k)
    }
    return Object.assign(c, { naturalWidth: w, naturalHeight: hi + more }) as unknown as HTMLImageElement
  }

  /** The shared part in the middle of the window, or its beginning where it is longer. */
  function toPart() {
    const p = panes[0]
    if (!p || !bands[0]) return
    const [y, end] = bands[0].map((x) => x * p.scrollHeight)
    p.scrollTop = y - Math.max(16, (p.clientHeight - (end - y)) / 2)
  }

  /** Beside the pictures: whether it got better, as far as anybody measured or wrote down. */
  function known(c: Change | null) {
    const old = c?.state === 'changed' && !step() ? olds.get(c.id) : undefined
    const measured = c && old ? measures(old, c.screen) : []
    const found = c ? [...ctx.findings(c.id)].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || bySeverity(a, b)) : []
    const worse = measured.some((m) => m.turn < 0)
    infoBtn.classList.toggle('is-telling', worse || found.some(isOpen))
    infoBtn.dataset.tip = [found.length ? plural(found.length, 'finding') : '', worse ? 'something got worse' : ''].filter(Boolean).join(', ') || 'What is known about it'
    facts.scrollTop = 0
    facts.replaceChildren(
      ...(found.length ? [h('h3', {}, plural(found.length, 'finding')), h('ul', { class: 'ch-found' }, ...found.map(finding))] : []),
      ...(measured.length ? [h('h3', {}, 'Measured'), h('dl', { class: 'ch-measured' }, ...measured.flatMap((m) => [
        h('dt', {}, m.name),
        h('dd', { class: m.turn > 0 ? 'is-better' : m.turn < 0 ? 'is-worse' : '' }, m.was === m.now ? `${m.now}, as before` : `${m.was} to ${m.now}${m.turn > 0 ? ', better' : m.turn < 0 ? ', worse' : ''}`),
      ]))] : []))
  }

  const SAYS: Record<Finding['status'], string> = { open: 'Open', partly: 'Partly fixed', fixed: 'Fixed', wontfix: 'Will not fix' }
  const finding = (f: Finding) => h('li', {}, h('span', { class: `ch-status is-${f.status}` }, SAYS[f.status], isOpen(f) && h('span', { class: 'quiet' }, `, ${f.severity}`)), h('span', {}, f.title))

  /** The one that comes next is fetched while this one is looked at. */
  function ahead() {
    if (!now) return
    const { row, screen } = now
    const line = rows[rows.findIndex((r) => r.id === row.id && r.section === row.section) + 1]
    const of = row.part?.screens
    const did = line?.change && stepOf(line.change, line.section, commits())
    if (did) {
      for (const s of [did.was, did.now]) if (s) new Image().src = ctx.url(s.shot)
      return
    }
    const then = of ? ctx.screen(of[(of.indexOf(screen.id) + 1) % of.length]) : line && pickOf(line, null).screen
    const old = then && olds.get(then.id)
    if (then && ctx.screen(then.id)) new Image().src = ctx.url(then.shot)
    if (old) new Image().src = ctx.beforeUrl(old.shot)
  }

  /** A commit that brought the screen, or after which nothing leads to it any more. */
  function alone({ was, now }: Did) {
    const s = (now ?? was)!
    const { el: rule } = ruler()
    stage.append(h('p', { class: 'ch-why' }, icon(now ? 'plus' : 'minus', 13), h('span', {}, now ? 'This screen came with this commit.' : 'With this commit the way to this screen is gone. This is how it looked before.')),
      h('div', { class: 'ch-pair' }, pane(s, [around()[now ? 1 : 0]], h('div', { class: 'ch-full' }, h('div', { class: 'ch-sheet', style: { width: '100%', height: '100%' } }, picture(ctx.url(s.thumb), ctx.url(s.shot), s.title).el))), rule))
    resize = () => sizes(s, s.size, windowOf(ctx, s), 1)
  }

  /** There is only one picture, or only one that can be read. */
  function one(c: Change) {
    const was = c.state === 'broken' && compared!.broken.get(c.id) === 'later' ? olds.get(c.id) : c.state === 'removed' || !ctx.screen(c.id) ? c.screen : undefined
    const s = was ?? c.screen
    const from = was ? ctx.beforeUrl : ctx.url
    const { el: rule } = ruler()
    stage.append(h('p', { class: 'ch-why' }, icon(c.state === 'new' ? 'plus' : c.state === 'removed' ? 'minus' : 'triangleAlert', 13), h('span', {}, why(c))),
      h('div', { class: 'ch-pair' }, pane(s, [was ? tag('Before', earlier) : tag('After', later)], h('div', { class: 'ch-full' }, h('div', { class: 'ch-sheet', style: { width: '100%', height: '100%' } }, picture(from(s.thumb), from(s.shot), s.title).el))), rule))
    resize = () => sizes(s, s.size, windowOf(ctx, s), 1)
  }

  function why(c: Change) {
    if (c.state === 'new' && c.unreached) return 'This screen is new, or it was reached another way before: the same clicks do not lead to it in the earlier state.'
    if (c.state === 'new') return 'This screen is new. The capture before does not have it.'
    if (c.state === 'removed') return 'This screen is gone. Only the capture before has it.'
    if (c.state === 'unknown') return 'Nobody knows whether this one changed: the capture broke off before it. Capture again to find out.'
    const side = compared!.broken.get(c.id)
    if (!side) return 'The two pictures could not be compared.'
    return `The picture ${side === 'later' ? 'after' : 'before'} is missing or damaged, so nothing can be compared. Capture it again. This is the one ${side === 'later' ? 'before' : 'after'}.`
  }

  /** `through`: from where to where the line has to be, in percent, to show something of both. */
  function slider(p: HTMLElement, through?: [number, number]) {
    const win = p.querySelector<HTMLElement>('.ch-win')!
    const cut = h('div', { class: 'ch-cut', role: 'slider', tabindex: '0', 'aria-label': 'How much of the picture before is shown', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-orientation': 'horizontal' }, h('b', {}, icon('slide', 16)))
    let now = 0
    const put = (v: number) => {
      now = Math.min(100, Math.max(0, v))
      win.style.setProperty('--cut', `${now}%`)
      cut.setAttribute('aria-valuenow', String(Math.round(now)))
    }
    const set = (v: number) => {
      put(v)
      kept.cut = now
    }
    const follow = (e: PointerEvent) => {
      const r = win.getBoundingClientRect()
      set(((e.clientX - r.left) / r.width) * 100)
    }
    win.append(cut)
    win.addEventListener('pointerdown', (e) => {
      if (e.button) return
      win.setPointerCapture(e.pointerId)
      follow(e)
      cut.focus({ preventScroll: true })
      e.preventDefault()
    })
    win.addEventListener('pointermove', (e) => win.hasPointerCapture(e.pointerId) && follow(e))
    // The line lies over the page and would keep the wheel from it.
    cut.addEventListener('wheel', (e) => panes[0].scrollBy(0, e.deltaMode ? e.deltaY * 32 : e.deltaY), { passive: true })
    cut.addEventListener('keydown', (e) => {
      const by = e.shiftKey ? 10 : 2
      const to = { ArrowLeft: now - by, ArrowRight: now + by, Home: 0, End: 100 }[e.key]
      if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault()
      set(to)
    })
    put(through && (kept.cut <= through[0] || kept.cut >= through[1]) ? (through[0] + through[1]) / 2 : kept.cut)
  }

  let turnOver = (_to: boolean) => {}
  let pressed = 0
  function flip(p: HTMLElement, tags: HTMLElement[]) {
    const win = p.querySelector<HTMLElement>('.ch-win')!
    const said = h('span', { class: 'unseen', 'aria-live': 'polite' })
    const hint = kept.flips < 2 && h('p', { class: 'ch-hint' }, 'Click or ', h('kbd', {}, 'F'), ' to flip, hold for a look')
    win.append(said, ...(hint ? [hint] : []))
    turnOver = (to) => {
      flipped = to
      p.classList.toggle('is-flipped', to)
      tags.forEach((t, i) => t.classList.toggle('is-on', to === !i))
      said.textContent = to ? 'Before' : 'After'
    }
    win.addEventListener('pointerdown', (e) => !e.button && press())
    win.addEventListener('pointerup', release)
    win.addEventListener('pointercancel', release)
    turnOver(flipped)
  }
  const press = () => ((pressed = performance.now()), kept.flips++, turnOver(!flipped))
  const release = () => {
    if (pressed && performance.now() - pressed > HOLD) turnOver(!flipped)
    pressed = 0
  }

  function nextDifference() {
    const p = panes[0]
    if (!bands.length || !p) return
    // A stretch longer than the window is gone through a window at a time.
    const page = Math.max(160, p.clientHeight - 100)
    const lead = p.clientHeight * 0.2
    const tops = bands.flatMap(([x, y]) => {
      const [from, long] = [x * p.scrollHeight - lead, (y - x) * p.scrollHeight]
      return Array.from({ length: Math.max(1, Math.ceil(long / page)) }, (_, i) => Math.max(0, from + i * page))
    })
    const most = p.scrollHeight - p.clientHeight
    p.scrollTo({ top: tops.find((y) => Math.min(y, most) > p.scrollTop + 4) ?? tops[0], behavior: calm() ? 'instant' : 'smooth' })
  }

  // ---- keys and life ----

  addEventListener('keydown', (e) => {
    const t = e.target instanceof Element ? e.target : null
    const onSlider = !!t?.closest('[role=slider]') && !e.ctrlKey && !e.metaKey && !e.altKey
    const letter = e.key.toLowerCase()
    if (ctx.state.view !== 'changes' || el.inert || e.shiftKey || !(freeKey(e) || (onSlider && /^([jkfmdilnp]|enter|escape|page(up|down)|arrow(up|down))$/.test(letter)))) return
    const page = (by: number) => () => panes[0]?.scrollBy({ top: by * panes[0].clientHeight * 0.85, behavior: calm() ? 'instant' : 'smooth' })
    const does: Record<string, () => void> = {
      arrowleft: () => go(-1), arrowup: () => go(-1), k: () => go(-1), arrowright: () => go(1), arrowdown: () => go(1), j: () => go(1),
      pageup: page(-1), pagedown: page(1),
      f: () => {
        if (e.repeat || !now || !isPair()) return
        if (wayOf(now) !== 'flip') choose('flip')
        press()
      },
      m: () => !marksBtn.disabled && toggleMarks(),
      l: () => !leftBtn.hidden && toggleLeft(),
      d: nextDifference,
      n: () => through(1),
      p: () => through(-1),
      i: () => !infoBtn.hidden && toggleFacts(),
    }
    // A button in focus is pressed by Enter; the row that is chosen has nothing left to do.
    if (!t?.closest('button, a, summary') || t.closest('.ch-item[aria-current]')) does.enter = enlarge
    // Where the comparison covers the list, Escape goes back to it.
    if (narrow.matches && ctx.state.at) does.escape = () => ctx.go({ at: null })
    if (!does[letter]) return
    e.preventDefault()
    does[letter]()
  }, { signal: spy.signal })
  addEventListener('keyup', (e) => e.key.toLowerCase() === 'f' && release(), { signal: spy.signal })
  addEventListener('blur', release, { signal: spy.signal })
  const watch = new ResizeObserver((all) => all.forEach((e) => (e.target === top ? chart() : resize())))
  watch.observe(stage)
  watch.observe(top)
  onTheme(chart, spy.signal)
  compared.first(readAt(ctx.state.at).id)
  const deaf = compared.onChange(() => (soon ||= window.setTimeout(live, OFTEN)))
  if (compared.total) live()
  else fill()

  function without(id: string | null) {
    absent = id
    stage.classList.toggle('is-away', !!id && id === now?.screen.id)
  }

  return {
    update(was) {
      const s = ctx.state
      if (was.at !== s.at) compared.first(readAt(s.at).id)
      if (was.device !== s.device) sift()
      else if (was.q !== s.q) fill(true)
      if (was.at !== s.at) {
        const to = chosen()
        if (to && alike(to, now) && to.row.section === now?.row.section) {
          now = to
          mark()
          tell()
        }
        else open(to)
      }
    },
    destroy() {
      turn++
      clearTimeout(soon)
      deaf()
      spy.abort()
      watch.disconnect()
      aboutPop.close()
      filterPop.close()
      root.remove()
    },
    pictureOf(id) {
      const pic = id === now?.screen.id && [...stage.querySelectorAll('.ch-win')].at(-1)
      return pic ? within(el, pic, now && /phone|tablet/.test(ctx.kind(now.screen.device)) ? 5 : 0) : null
    },
    without,
  }
}
