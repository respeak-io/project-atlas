import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Past, pastOf } from '../src/past.mjs'
import { atlas, CONFIG, footer, PAGES, repository, SERVER } from './fixtures/repository.mjs'

/** @type {string} */
let tmp
beforeAll(() => {
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'atlas-past-')))
})
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }))

const page = (/** @type {string} */ id, text = '') => ({ [`pages/${id}.html`]: `<h1>${id}</h1><p>${text}</p>` })

describe('what changed, from the captures there have been', () => {
  /** @type {ReturnType<typeof repository>} */
  let repo
  /** @type {Record<string, string>} */
  const sha = {}
  const file = () => join(repo.dir, 'atlas/atlas.config.mjs')
  const past = () => /** @type {Past} */ (pastOf(file()))
  const later = () => join(repo.dir, 'atlas/.out-changes')
  const diff = () => JSON.parse(readFileSync(join(later(), 'diff.json'), 'utf8'))
  const by = () => Object.fromEntries(diff().screens.map((/** @type {any} */ s) => [s.id.replace('--phone', ''), [s.state, ...(s.by ?? []).map((/** @type {any} */ c) => c.commits.join(' '))]]))
  const capture = async (/** @type {string[]} */ ...args) => {
    const r = await atlas(repo.dir, ['capture', ...args])
    expect(r.code, r.text).toBe(0)
    return r.text
  }

  beforeAll(async () => {
    repo = repository(join(tmp, 'Eine App'))
    sha.start = repo.commit('Start', { 'server.mjs': SERVER, 'footer.html': footer('Imprint'), '.gitignore': 'atlas/.out*/\nsecret.txt\n', ...page('home'), ...page('shop'), ...page('about'), ...page('contact') })
    repo.write({ 'atlas/atlas.config.mjs': CONFIG, 'secret.txt': 'x' })
    sha.first = repo.commit('The atlas', {})
    await capture()
    sha.shop = repo.commit('The shop has a sale', page('shop', 'Everything for half the money, today only'))
    await capture('shop')
    sha.about = repo.commit('About us', page('about', 'Who we are and what we have been doing all these years'))
    sha.footer = repo.commit('A new footer', { 'footer.html': footer('Imprint, privacy, jobs', '#223355') })
    await capture()
    // Captured first, committed afterwards.
    repo.write(page('contact', 'Write to us at any time, we answer within a day'))
    await capture('contact')
    sha.contact = repo.commit('How to reach us', {})
  }, 600_000)

  test('each change has its commit, or those it may be from, and the app is not started', async () => {
    const before = repo.git('status', '--porcelain', '--untracked-files=all')
    repo.write({ 'secret.txt': 'x' })
    const text = await capture('--since', sha.first, '--known')
    expect(text).not.toMatch(/Capturing|captured\./)
    expect(by(), text).toEqual({
      home: ['same'], shop: ['changed', sha.shop], about: ['changed', `${sha.shop} ${sha.about} ${sha.footer}`], contact: ['changed', sha.contact], news: ['same'],
    })
    const d = diff()
    expect(d.shared).toHaveLength(1)
    expect(d.shared[0]).toMatchObject({ name: 'Footer', by: [{ commits: [`${sha.about}`, sha.footer] }] })
    // The contact page alone was captured last.
    expect(d.notes).toEqual([expect.stringMatching(/^4 of 5 screens were not in the last captures/)])
    for (const s of d.screens) for (const c of s.by ?? []) for (const x of [c.was, c.now]) for (const f of [x.shot, x.thumb]) expect(existsSync(join(later(), f)), f).toBe(true)
    expect(JSON.parse(readFileSync(join(later(), 'atlas.json'), 'utf8')).commit).toBe(sha.contact)
    expect(JSON.parse(readFileSync(join(`${later()}-before`, 'atlas.json'), 'utf8')).commit).toBe(sha.first)
    expect(repo.git('status', '--porcelain', '--untracked-files=all')).toBe(before)
    expect(readdirSync(join(repo.dir, 'atlas')).sort()).toEqual(['.out', '.out-changes', '.out-changes-before', 'atlas.config.mjs'])
  }, 300_000)

  test('a commit nobody captured is said to be one, on either side', async () => {
    await capture('--since', sha.start, '--known')
    expect(diff().notes[0]).toMatch(new RegExp(`no capture of ${sha.start} .*starts at ${sha.first}`))
    await capture('--since', sha.first, '--to', sha.about, '--known')
    expect(diff().notes[0]).toMatch(new RegExp(`the last commit.*from ${sha.shop}`))
    // The others were captured once, so nobody knows.
    expect(by()).toEqual({ shop: ['changed', sha.shop] })
    expect(diff().unknown.sort()).toEqual(['about--phone', 'contact--phone', 'home--phone', 'news--phone'])
    const none = await atlas(repo.dir, ['capture', '--since', sha.contact, '--known'])
    expect(none.code).toBe(1)
    expect(none.text).toMatch(/There is nothing between/)
  }, 300_000)

  test('what stayed the same is stored once, and what is stored is the page as it was', async () => {
    const p = past()
    const size = p.size()
    await capture()
    expect(p.size() - size).toBeLessThan(6000)
    const last = /** @type {any} */ (p.entries().at(-1))
    const [version] = p.json(last.screens)['shop--phone']
    expect(p.page(p.json(version).page)).toBe(readFileSync(join(repo.dir, 'atlas/.out/screens/shop--phone/page.html'), 'utf8'))
  }, 300_000)

  test('a commit that was written anew is known by what it holds, and another worktree reads the same history', async () => {
    const was = repo.git('rev-parse', 'HEAD')
    repo.git('commit', '-q', '--amend', '-m', 'How to reach us, in other words')
    expect(repo.git('rev-parse', 'HEAD')).not.toBe(was)
    await capture('--since', sha.footer, '--known')
    expect(by()).toMatchObject({ contact: ['changed', repo.git('rev-parse', '--short=8', 'HEAD')] })
    const there = join(tmp, 'daneben')
    repo.git('worktree', 'add', '-q', there)
    const r = await atlas(there, ['history'])
    expect(r.text).toMatch(/5 captures, [\d.]+ (kB|MB)/)
    repo.git('worktree', 'remove', '--force', there)
  }, 300_000)

  test('over the limit the oldest go, but not the pinned ones and not how the app looks now', async () => {
    const pinned = await atlas(repo.dir, ['history', '--pin', sha.shop])
    expect(pinned.text).toMatch(new RegExp(`^\\* ${sha.shop}`, 'm'))
    const all = past().entries()
    const small = new Past(past().dir, file(), 'atlas', { limit: 0.000001 })
    /** @type {string[]} */
    const said = []
    small.trim((l) => said.push(l))
    const left = past().entries()
    expect(left.map((e) => e.file)).toEqual([all[1].file, all[4].file])
    expect(said).toEqual([expect.stringMatching(/3 of its oldest captures are gone/)])
    // What is left can still be read.
    for (const e of left) for (const [version] of Object.values(past().json(e.screens))) expect(past().page(past().json(version).page)).toMatch(/^<!doctype html>/i)
    expect((await atlas(repo.dir, ['history', '--pin', 'nope'])).code).toBe(1)
  }, 300_000)

  test('switched off, nothing is kept', async () => {
    const n = past().entries().length
    repo.write({ 'atlas/atlas.config.mjs': CONFIG.replace('history: {', 'history: { keep: false,') })
    await capture('home')
    expect(past().entries()).toHaveLength(n)
    expect(dirname(past().dir)).toBe(join(repo.dir, '.git', 'atlas'))
  }, 300_000)
})

describe('what the captures cannot say is not claimed', () => {
  let n = 0
  const setup = (config = CONFIG) => {
    const repo = repository(join(tmp, `r${n++}`))
    const out = join(repo.dir, 'atlas/.out-changes')
    const file = join(repo.dir, 'atlas/atlas.config.mjs')
    const run = async (/** @type {string[]} */ args, dir = repo.dir) => {
      const r = await atlas(dir, args)
      expect(r.code, r.text).toBe(0)
      return r.text
    }
    repo.write({ 'secret.txt': 'x' })
    const first = repo.commit('Start', { 'server.mjs': SERVER, 'footer.html': footer('Imprint'), '.gitignore': 'atlas/.out*/\nsecret.txt\n', 'atlas/atlas.config.mjs': config, ...page('home'), ...page('shop'), ...page('about'), ...page('contact') })
    const diff = () => JSON.parse(readFileSync(join(out, 'diff.json'), 'utf8'))
    return {
      repo, file, first, diff,
      past: () => /** @type {Past} */ (pastOf(file)),
      capture: (/** @type {string[]} */ ...a) => run(['capture', ...a]), run,
      known: async (/** @type {string} */ since, dir = repo.dir) => run(['capture', '--since', since, '--known'], dir),
      /** What changed, with the commits it may be from. */
      by: () => Object.fromEntries(diff().screens.filter((/** @type {any} */ s) => s.state !== 'same').map((/** @type {any} */ s) => [s.id.replace('--phone', ''), (s.by ?? []).map((/** @type {any} */ c) => c.commits.join(' '))])),
    }
  }

  test('a file git did not know is not put down to a commit without it', async () => {
    const { repo, first, capture, known, by, diff, run, past } = setup()
    await capture()
    repo.write({ ...page('about', 'Quite another text about all of us'), ...page('news', 'The latest news, of which there are many') })
    await capture()
    repo.git('add', 'pages/about.html')
    repo.git('commit', '-q', '-m', 'About')
    const about = repo.git('rev-parse', '--short=8', 'HEAD')
    await run(['history'])
    expect(past().entries().at(-1)?.dirty).toBeTruthy()
    // It shows this checkout, with the news not committed: nothing is said for sure.
    expect(await known(first)).toMatch(new RegExp(`Not committed yet, or by ${about}.*: .*news--phone`))
    expect(by()).toEqual({ about: [], news: [] })
    const news = repo.commit('News', {})
    await known(first)
    expect(by()).toEqual({ about: [`${about} ${news}`], news: [`${about} ${news}`] })
    expect(diff().notes).toBeUndefined()
  }, 300_000)

  test('a file that lies around keeps no capture out, and is named when it came in between', async () => {
    const { repo, first, capture, known, by, diff } = setup()
    await capture()
    repo.write({ 'scratch.txt': 'notes' })
    const only = (/** @type {string} */ m) => {
      repo.git('add', 'pages')
      repo.git('commit', '-q', '-m', m)
      return repo.git('rev-parse', '--short=8', 'HEAD')
    }
    repo.write(page('shop', 'Everything for half the money, today only'))
    const shop = only('Shop')
    await capture()
    repo.write(page('about', 'Quite another text about all of us'))
    const about = only('About')
    await known(first)
    expect(by()).toEqual({ shop: [shop] })
    expect(diff().notes.join()).toMatch(/Nobody captured the last commit.*Git did not know scratch\.txt/)
    await capture()
    await known(first)
    expect(by().shop).toEqual([shop])
    expect(about).toBeTruthy()
  }, 300_000)

  test('a new screen may be as old as the last capture without it', async () => {
    const { repo, capture, known, by } = setup(CONFIG.replace(JSON.stringify(PAGES), JSON.stringify(PAGES.slice(0, 4))))
    await capture()
    const b = repo.commit('News', { ...page('news', 'The latest news'), 'atlas/atlas.config.mjs': CONFIG })
    const c = repo.commit('Shop', page('shop', 'Everything for half the money, today only'))
    await capture('shop')
    const d = repo.commit('Contact', page('contact', 'Write to us at any time, we answer within a day'))
    await capture()
    await known(c)
    expect(by()).toMatchObject({ news: [`${b} ${c} ${d}`], contact: [`${b} ${c} ${d}`] })
  }, 300_000)

  test('a screen that got another id in the config did not come with a commit in between', async () => {
    const other = CONFIG.replace(JSON.stringify(PAGES), JSON.stringify(PAGES.slice(0, 4)))
    const { repo, first, capture, known, by } = setup()
    repo.write({ 'atlas/atlas.config.mjs': other })
    const a = repo.commit('Shop', page('shop', 'Everything for half the money, today only'))
    await capture()
    const b = repo.commit('Page', { ...page('news', 'The latest news, of which there are many'), 'atlas/atlas.config.mjs': CONFIG })
    await capture()
    await capture('--since', first)
    await known(first)
    // Nobody saw the news at the first commit under this config's id, so both are possible.
    expect(by().news).toEqual([`${a} ${b}`])
    expect(by().shop).toEqual([a])
  }, 300_000)

  test('another config or another file beside git is said, also of a capture of a few', async () => {
    const { repo, first, capture, known, diff } = setup()
    await capture()
    repo.commit('Words', { 'README.md': 'x', 'atlas/atlas.config.mjs': CONFIG.replace("'Fixture'", "'Fixture 2'") })
    await capture('home')
    await known(first)
    expect(diff().notes.join()).toMatch(new RegExp(`The config or the engine changed between the captures of ${first} and`))
    repo.write({ 'secret.txt': 'y' })
    repo.commit('More words', { 'README.md': 'y' })
    await capture('home')
    await known(first)
    expect(diff().notes.join()).toMatch(/A file of history\.copy changed between/)
  }, 300_000)

  test('what the base did meanwhile is not the doing of the branch that took it in', async () => {
    const { repo, capture, known, by, diff } = setup()
    const main = repo.git('branch', '--show-current')
    await capture()
    repo.git('switch', '-q', '-c', 'feat')
    const shop = repo.commit('Shop', page('shop', 'Everything for half the money, today only'))
    await capture()
    repo.git('switch', '-q', main)
    repo.commit('About', page('about', 'Quite another text about all of us'))
    await capture()
    repo.git('switch', '-q', 'feat')
    repo.git('merge', '-q', '--no-edit', main)
    await capture()
    await known(main)
    expect(by()).toEqual({ shop: [shop] })
    expect(diff().notes).toBeUndefined()
  }, 300_000)

  test('the work in another worktree, or work that was given up, is not this checkout', async () => {
    const { repo, capture, first, known, by, run } = setup()
    await capture()
    repo.commit('Shop', page('shop', 'Everything for half the money, today only'))
    await capture()
    const there = join(tmp, `w${n}`)
    repo.git('worktree', 'add', '-q', there)
    writeFileSync(join(there, 'secret.txt'), 'x')
    writeFileSync(join(there, 'pages/about.html'), '<h1>An experiment</h1>')
    await run(['capture'], there)
    expect(await known(first)).not.toMatch(/Not committed/)
    expect(Object.keys(by())).toEqual(['shop'])
    expect(await run(['capture', '--since', first, '--known'], there)).toMatch(/Not committed yet: about--phone/)
    repo.git('worktree', 'remove', '--force', there)
  }, 300_000)

  test('of a screen nobody captured since, nothing is said', async () => {
    const { repo, capture, first, known, by, diff } = setup()
    await capture()
    const both = repo.commit('Both', { ...page('shop', 'Everything for half the money, today only'), ...page('about', 'Quite another text about all of us') })
    await capture('shop')
    expect(await known(first)).toMatch(/4 not known, because nobody captured them since, or their journeys broke off: /)
    expect(by()).toEqual({ shop: [both] })
    expect(diff().screens).toHaveLength(1)
    expect(diff().unknown).toContain('about--phone')
  }, 300_000)

  test('a damaged object is written again, and what is in use is not cleared away', async () => {
    const { repo, capture, first, known, past, file } = setup()
    await capture()
    const p = past()
    const [version] = p.json(/** @type {any} */ (p.entries()[0]).screens)['shop--phone']
    writeFileSync(`${p.at(version)}.br`, '')
    repo.commit('About', page('about', 'Quite another text about all of us'))
    expect(await capture()).not.toMatch(/Not in the history/)
    expect(p.read(version)).not.toBeNull()
    await known(first)
    // Old enough to be cleared, and taken up again by whoever adds a capture right now.
    const old = new Date(Date.now() - 7_200_000)
    for (const o of p.objects()) utimesSync(o.file, old, old)
    expect(p.whole(version)).not.toBeNull()
    for (const e of p.entries()) rmSync(join(p.dir, 'captures', e.file))
    new Past(p.dir, file, 'atlas', { limit: 0.000001 }).trim(() => {})
    expect(p.whole(version)).not.toBeNull()
  }, 300_000)

  test('looking back does not push out how the app looks now', async () => {
    const { repo, capture, first, past, file } = setup()
    repo.commit('About', page('about', 'Quite another text about all of us'))
    await capture()
    await capture('--since', first)
    expect(past().entries()).toHaveLength(2)
    new Past(past().dir, file, 'atlas', { limit: 0.000001 }).trim(() => {})
    expect(past().entries().map((e) => e.commit)).toEqual([repo.git('rev-parse', 'HEAD')])
  }, 300_000)

  /** A branch that changed the shop, a base that changed the about page, and the one merged into the other. */
  const merged = async (/** @type {{ base?: boolean }} */ { base = true } = {}) => {
    const s = setup()
    const { repo, capture } = s
    const main = repo.git('branch', '--show-current')
    await capture()
    repo.git('switch', '-q', '-c', 'feat')
    const shop = repo.commit('Shop', page('shop', 'Everything for half the money, today only'))
    await capture()
    repo.git('switch', '-q', main)
    repo.commit('About', page('about', 'Quite another text about all of us'))
    if (base) await capture()
    repo.git('switch', '-q', 'feat')
    repo.git('merge', '-q', '--no-edit', main)
    return { ...s, main, shop, merge: repo.git('rev-parse', '--short=8', 'HEAD') }
  }

  test('a commit from before the merge is not blamed for what the base did', async () => {
    const { repo, capture, known, by, diff, main, shop, merge } = await merged()
    await capture('shop')
    await known(main)
    expect(by()).toEqual({ shop: [shop] })
    expect(diff().unknown).toContain('about--phone')
    const about = repo.commit('About again', page('about', 'A third text, which says it all once more'))
    await capture()
    await known(main)
    expect(by().shop).toEqual([shop])
    expect(by().about).toHaveLength(1)
    expect(by().about[0]).not.toContain(shop)
    expect(by().about[0]).toContain(about)
    expect(merge).toBeTruthy()
  }, 300_000)

  test('nor the merge, when nobody captured the base', async () => {
    const { capture, known, by, diff, main, shop } = await merged({ base: false })
    await capture()
    expect(await known(main)).toMatch(/No commit found for: about--phone/)
    expect(by()).toEqual({ shop: [shop], about: [] })
    expect(diff().notes.join()).toMatch(/was not captured/)
  }, 300_000)

  test('new files of another worktree, or that are gone again, are not in this checkout', async () => {
    const { repo, capture, first, known, by, run } = setup()
    await capture()
    const shop = repo.commit('Shop', page('shop', 'Everything for half the money, today only'))
    await capture()
    const there = join(tmp, `w${n}`)
    repo.git('worktree', 'add', '-q', there)
    writeFileSync(join(there, 'secret.txt'), 'x')
    writeFileSync(join(there, 'pages/news.html'), '<h1>An experiment</h1>')
    await run(['capture'], there)
    await known(first)
    expect(by()).toEqual({ shop: [shop] })
    repo.git('worktree', 'remove', '--force', there)
    repo.write(page('news', 'The latest news'))
    await capture()
    expect(await known(first)).toMatch(/Not committed yet: news--phone/)
    rmSync(join(repo.dir, 'pages/news.html'))
    await known(first)
    expect(by()).toEqual({ shop: [shop] })
  }, 300_000)

  test('a file that lay there all the time does not make the last commit doubtful', async () => {
    const { repo, capture, first, known, by, diff } = setup()
    repo.write({ 'scratch.txt': 'notes' })
    await capture()
    repo.write(page('shop', 'Everything for half the money, today only'))
    repo.git('add', 'pages')
    repo.git('commit', '-q', '-m', 'Shop')
    await capture()
    expect(await known(first)).not.toMatch(/Not committed/)
    expect(by()).toEqual({ shop: [repo.git('rev-parse', '--short=8', 'HEAD')] })
    expect(diff().notes).toBeUndefined()
  }, 300_000)

  test('nor does it cost the captures when it is edited or deleted afterwards', async () => {
    const { repo, capture, first, known, by } = setup()
    repo.write({ 'scratch.txt': 'notes' })
    await capture()
    repo.write(page('shop', 'Everything for half the money, today only'))
    repo.git('add', 'pages')
    repo.git('commit', '-q', '-m', 'Shop')
    await capture()
    const shop = repo.git('rev-parse', '--short=8', 'HEAD')
    repo.write({ 'scratch.txt': 'more notes' })
    await known(first)
    expect(by()).toEqual({ shop: [shop] })
    rmSync(join(repo.dir, 'scratch.txt'))
    await known(first)
    expect(by()).toEqual({ shop: [shop] })
  }, 300_000)

  test('what the branch captured of its own change stays, with captures of a few on both sides', async () => {
    const { repo, capture, known, by } = setup()
    const main = repo.git('branch', '--show-current')
    await capture()
    repo.git('switch', '-q', '-c', 'feat')
    const shop = repo.commit('Shop', page('shop', 'Everything for half the money, today only'))
    await capture('shop')
    repo.git('switch', '-q', main)
    repo.commit('About', page('about', 'Quite another text about all of us'))
    await capture('about')
    repo.git('switch', '-q', 'feat')
    repo.git('merge', '-q', '--no-edit', main)
    await capture('about')
    await known(main)
    expect(by()).toEqual({ shop: [shop] })
  }, 300_000)

  test('a damaged page costs that screen and nothing else, and the next capture writes it again', async () => {
    const { repo, capture, first, known, past, by, diff } = setup()
    await capture()
    const p = past()
    const [version] = p.json(/** @type {any} */ (p.entries()[0]).screens)['shop--phone']
    writeFileSync(`${p.at(p.json(version).page)}.br`, '')
    const about = repo.commit('About', page('about', 'Quite another text about all of us'))
    rmSync(join(repo.dir, 'atlas/.out'), { recursive: true, force: true })
    await capture()
    await known(first)
    expect(by()).toEqual({ about: [about] })
    const now = past()
    const [again] = now.json(/** @type {any} */ (now.entries().at(-1)).screens)['shop--phone']
    expect(now.whole(again)).not.toBeNull()
    expect([...diff().screens.map((/** @type {any} */ s) => s.id), ...(diff().unknown ?? [])]).toContain('shop--phone')
  }, 300_000)
})
