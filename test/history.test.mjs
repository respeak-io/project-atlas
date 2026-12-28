import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Elsewhere, installIn, moved } from '../src/elsewhere.mjs'
import { alive } from '../src/engine/ports.mjs'
import { check } from '../src/engine/config.mjs'
import { rangeOf } from '../src/history.mjs'
import { givenOf, isCurrent, keyOf, remember } from '../src/made.mjs'
import { LOST, search, trace } from '../src/trace.mjs'
import { atlas, CLI, CONFIG, footer, PAGES, repository, SERVER } from './fixtures/repository.mjs'

/** @type {string} */
let tmp
beforeAll(() => {
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'atlas-history-')))
})
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }))

describe('what a branch did to the screens', () => {
  /** @type {ReturnType<typeof repository>} */
  let repo
  /** @type {Record<string, string>} */
  const sha = {}
  const state = () => ({
    status: repo.git('status', '--porcelain', '--untracked-files=all'), refs: repo.git('for-each-ref'), head: repo.git('symbolic-ref', 'HEAD'),
    worktrees: repo.git('worktree', 'list'), stash: repo.git('stash', 'list'), config: repo.git('config', '--local', '--list'),
    index: readFileSync(join(repo.dir, '.git/index')).toString('base64'),
  })
  const out = (/** @type {string} */ name = '.out') => join(repo.dir, 'atlas', name)
  const diff = (/** @type {string} */ name = '.out') => JSON.parse(readFileSync(join(out(name), 'diff.json'), 'utf8'))
  /** Of runs that are over: others may be going on. */
  const copies = () => readdirSync(tmpdir()).filter((f) => /^atlas-at-/.test(f) && (f.startsWith(`atlas-at-${process.pid}-`) || !alive(Number(f.split('-')[2]))))

  beforeAll(() => {
    repo = repository(join(tmp, 'Eine App'))
    const page = (/** @type {string} */ id, text = '') => ({ [`pages/${id}.html`]: `<h1>${id}</h1><p>${text}</p>` })
    sha.base = repo.commit('Start', { 'server.mjs': SERVER, 'footer.html': footer('Imprint'), '.gitignore': 'atlas/.out*/\nsecret.txt\n', ...page('home'), ...page('shop'), ...page('about'), ...page('contact') })
    repo.git('tag', '-a', 'v1', '-m', 'one')
    repo.git('checkout', '-q', '-b', 'sams-work')
    sha.readme = repo.commit('Read me', { 'README.md': 'Words' })
    sha.shop = repo.commit('The shop has a sale', page('shop', 'Everything for half the money, today only'))
    sha.dead = repo.commit('Does not start', { ...page('about', 'Who we are and what we have been doing all these years'), 'server.mjs': 'throw new Error("not today")' })
    sha.alive = repo.commit('Starts again', { 'server.mjs': SERVER })
    sha.footer = repo.commit('A new footer', { 'footer.html': footer('Imprint, privacy, jobs', '#223355') })
    sha.news = repo.commit('A page with news', page('news', 'Nothing yet'))
    sha.shop2 = repo.commit('The sale is over', page('shop', 'Back to the usual prices, thank you all for coming by'))
    // Never committed: the config, and a page somebody is working on.
    repo.write({ ...page('contact', 'Write to us at any time, we answer within a day'), 'atlas/atlas.config.mjs': CONFIG, 'secret.txt': 'x' })
    repo.git('stash', 'push', '-q', '--', 'pages/contact.html')
    repo.git('stash', 'apply', '-q')
  })

  test('every change gets its commit, the footer once, and the repository stays as it was', async () => {
    const before = state()
    const { code, text } = await atlas(repo.dir, ['capture', '--since', 'v1', '--commits'])
    expect(code, text).toBe(0)
    expect(state()).toEqual(before)
    expect(copies()).toEqual([])
    expect(readdirSync(join(repo.dir, 'atlas')).sort()).toEqual(['.out', `.out-${sha.base}`, 'atlas.config.mjs'])
    expect(JSON.parse(readFileSync(join(out(`.out-${sha.base}`), 'atlas.json'), 'utf8'))).toMatchObject({ branch: 'v1', failed: [] })

    const { screens, shared, commits } = diff()
    const by = Object.fromEntries(screens.map((/** @type {any} */ s) => [s.id, [s.state, ...(s.by ?? []).map((/** @type {any} */ c) => c.commits.join(' '))]]))
    expect(by, text).toEqual({
      'home--phone': ['same'],
      'shop--phone': ['changed', sha.shop, sha.shop2],
      'about--phone': ['changed', `${sha.dead} ${sha.alive}`],
      // Changed and not committed: the format has no word for it.
      'contact--phone': ['changed'],
      'news--phone': ['changed', sha.news],
    })
    // Before and after each commit, also of the captures that are gone by now. The last one is the capture itself.
    const [sale, over] = screens.find((/** @type {any} */ s) => s.id === 'shop--phone').by
    expect([sale.was.shot, sale.now.shot, over.now.shot].map((f) => dirname(f))).toEqual([expect.stringMatching(/^commits\/(before|[0-9a-f]{8})\/shop--phone$/), expect.stringMatching(/^commits\/[0-9a-f]{8}\/shop--phone$/), expect.stringMatching(/^(commits\/[0-9a-f]{8}|screens)\/shop--phone$/)])
    for (const s of screens) for (const c of s.by ?? []) for (const x of [c.was, c.now]) for (const f of [x.shot, x.thumb]) expect(existsSync(join(out(), f)), f).toBe(true)
    expect(readFileSync(join(out(), sale.now.shot)).equals(readFileSync(join(out(), sale.was.shot)))).toBe(false)
    expect(shared).toHaveLength(1)
    expect(shared[0]).toMatchObject({ name: 'Footer', device: 'phone', by: [{ commits: [sha.footer] }] })
    expect(shared[0].screens).toHaveLength(5)
    expect(commits.map((/** @type {any} */ c) => c.sha)).toEqual([sha.shop, sha.dead, sha.alive, sha.footer, sha.news, sha.shop2])
    expect(commits[0]).toEqual({ sha: sha.shop, subject: 'The shop has a sale', author: 'Sam', at: expect.stringMatching(/^2026-12-01T03:00:00/) })

    expect(text).toMatch(/Footer changed on 5 screens \(phone\)[\s\S]*4 changed, 0 new, 0 removed, 1 the same/)
    expect(text).toMatch(/Does not start: cannot be captured \(Error: not today\)/)
    expect(text).toMatch(/A new footer\n\s+Footer on 5 screens/)
    expect(text).toContain(`about--phone  (this one or ${sha.alive})`)
    expect(text).toMatch(/Not committed yet: contact--phone/)
    // Each commit at most once.
    for (const s of Object.values(sha)) expect(text.match(new RegExp(`^  ${s} .*(At most \\d+ more|That was the last one)`, 'gm'))?.length ?? 0, s).toBeLessThan(2)
  }, 600_000)

  test('what is captured already is used again; another commit and a date work as well', async () => {
    const again = await atlas(repo.dir, ['capture', '--since', 'v1'])
    expect(again.text).toMatch(/shows this checkout as it is/)
    expect(again.text).toMatch(/has been captured before/)
    expect(again.text).not.toMatch(/Capturing/)
    // Its pictures belong to the comparison that is replaced.
    expect(existsSync(join(out(), 'commits'))).toBe(false)
    // Somebody goes on working, and only the later state is new.
    repo.write({ 'pages/home.html': '<h1>Something else altogether</h1>' })
    const more = await atlas(repo.dir, ['capture', '--since', sha.base])
    expect(more.text).toMatch(/Capturing this checkout[\s\S]*has been captured before/)
    expect(diff().screens.find((/** @type {any} */ s) => s.id === 'home--phone').state).toBe('changed')
    repo.git('checkout', '-q', '--', 'pages/home.html')
    // Taken back: no file is newer than the capture, and it is outdated all the same.
    const { code, text } = await atlas(join(repo.dir, 'pages'), ['capture', '--config', '../atlas/atlas.config.mjs', '--since', '2026-12-01T01:30:00Z', '--to', sha.shop])
    expect(text).toMatch(/The last commit before 2026-12-01T01:30:00Z: /)
    // The server is started where the user is, and there it is not.
    expect(code).toBe(1)
    expect(text).toMatch(/could not be captured/)
    expect(text).not.toMatch(/\n\s+at .*atlas/)
    const to = await atlas(repo.dir, ['capture', '--since', '2026-12-01T01:30:00Z', '--to', sha.shop])
    expect(to.code, to.text).toBe(0)
    expect(diff(`.out-${sha.shop}`).screens.filter((/** @type {any} */ s) => s.state === 'changed').map((/** @type {any} */ s) => s.id)).toEqual(['shop--phone'])
    expect((await atlas(repo.dir, ['capture', '--since', 'v1'])).text).toMatch(/Capturing this checkout/)
  }, 600_000)

  test('stopped halfway it leaves nothing behind, and a later run clears up after one that was ended', async () => {
    const before = state()
    const gone = [join(tmpdir(), 'atlas-at-999999-abcdef'), out('.out.new-abcdef12-999999')]
    for (const dir of gone) mkdirSync(dir)
    const { history } = await import('../src/history.mjs')
    const file = join(repo.dir, 'atlas/atlas.config.mjs')
    const config = (await import(pathToFileURL(file).href)).default
    const cwd = process.cwd
    process.cwd = () => repo.dir
    try {
      // While a commit is captured for the search, and while the first one is.
      for (const [since, when] of /** @type {[string, RegExp][]} */ ([['v1', /^Looking for/], [sha.readme, /^Capturing [0-9a-f]/]])) {
        const stop = new AbortController()
        /** @type {string[]} */
        const lines = []
        await expect(history(config, {
          since, commits: true, out: out(), file, signal: stop.signal,
          log: (line) => void (lines.push(line), when.test(line) && setTimeout(() => stop.abort(), 1500)),
        }), lines.join('\n')).rejects.toThrow(/Stopped/)
        expect(copies()).toEqual([])
      }
    } finally {
      process.cwd = cwd
    }
    expect(gone.filter(existsSync)).toEqual([])
    expect(readdirSync(join(repo.dir, 'atlas')).filter((f) => /new|old/.test(f))).toEqual([])
    expect(state()).toEqual(before)
    expect(diff().screens).toHaveLength(5)
  }, 600_000)

  test('says what it cannot do', async () => {
    repo.write({ 'atlas/fixed.mjs': CONFIG.replace('async start(', 'base: "http://127.0.0.1:1", async begin('), 'atlas/lacks.mjs': CONFIG.replace('secret.txt', 'nowhere.env') })
    for (const [args, says] of /** @type {[string[], RegExp][]} */ ([
      [['--since', 'nope'], /nope is no commit, branch, tag or date/],
      [['--since=--output=x'], /--output=x is no commit/],
      [['--since', 'v1', '--to', 'nope'], /There is no commit, branch or tag nope/],
      [['--since', '1999-01-01'], /There is no commit before 1999-01-01/],
      [['--since', '2026-13-45'], /2026-13-45 is not a date/],
      [['--since', 'v1', '--to', 'v1'], /There is nothing between v1 and v1/],
      [['shop', '--since', 'v1'], /takes no filter \(shop\)/],
      [['--to', 'v1'], /--to needs --since/],
      [['--commits'], /--commits needs --since/],
      [['--since', 'v1', '--config', 'atlas/fixed.mjs'], /has no start\(\)/],
      [['--since', 'v1', '--config', 'atlas/lacks.mjs'], /there is no nowhere\.env/],
    ])) {
      const { code, text } = await atlas(repo.dir, ['capture', ...args])
      expect(text, args.join(' ')).toMatch(says)
      expect(code).toBe(1)
      expect(text).not.toMatch(/\n\s+at /)
    }
  })
})

describe('which commits', () => {
  test('what a branch took over from its base is not its work, though it changed the same screen', async () => {
    const { dir, git, commit, write } = repository(join(tmp, 'both'))
    const about = (/** @type {string} */ first, /** @type {string} */ last) => ({ 'pages/about.html': [first, ...'abcdefgh', last].map((t) => `<p>${t}</p>\n`).join('') })
    commit('base', { 'server.mjs': SERVER, 'footer.html': footer('Imprint'), '.gitignore': 'atlas/.out*/\n', 'pages/home.html': '<h1>home</h1>', ...about('Us', 'Bye') })
    git('branch', '-m', 'main')
    git('checkout', '-q', '-b', 'feature')
    const mine = commit('My words', about('All of us who work here', 'Bye'))
    git('checkout', '-q', 'main')
    commit('Their words', { ...about('Us', 'See you soon, and take care'), 'footer.html': footer('Imprint and jobs', '#223355') })
    git('checkout', '-q', 'feature')
    git('merge', '-q', '--no-edit', 'main')
    write({ 'atlas/atlas.config.mjs': CONFIG.replace(JSON.stringify(PAGES), '["home", "about"]').replace(/  history: .*\n/, '') })
    const { code, text } = await atlas(dir, ['capture', '--since', 'main', '--commits'])
    expect(code, text).toBe(0)
    const { screens, shared, commits } = JSON.parse(readFileSync(join(dir, 'atlas/.out/diff.json'), 'utf8'))
    expect(screens, text).toEqual([{ id: 'home--phone', state: 'same', changed: 0 }, { id: 'about--phone', state: 'changed', changed: expect.any(Number), by: [{ commits: [mine], was: expect.objectContaining({ shot: 'commits/before/about--phone/shot.webp' }), now: expect.objectContaining({ shot: `commits/${mine}/about--phone/shot.webp` }) }] }])
    expect(shared).toBe(undefined)
    expect(commits.map((/** @type {any} */ c) => c.sha)).toEqual([mine])
    expect(text).toMatch(/before the first of them: 1 screen/)
  }, 600_000)

  test('a branch that took in its base: from where they parted, and the merge is known for what it is', () => {
    const { dir, git, commit } = repository(join(tmp, 'merged'))
    commit('base', { a: '1', 'atlas/atlas.config.mjs': '' })
    const base = git('rev-parse', 'HEAD')
    git('branch', '-m', 'main')
    git('checkout', '-q', '-b', 'feature')
    commit('one', { b: '1' })
    git('checkout', '-q', 'main')
    commit('elsewhere', { c: '1' })
    const theirs = git('rev-parse', 'HEAD')
    git('checkout', '-q', 'feature')
    git('merge', '-q', '--no-edit', 'main')
    commit('config only', { 'atlas/atlas.config.mjs': '//' })
    commit('nothing', {})
    commit('two', { b: '2' })
    git('checkout', '-q', 'main')
    commit('later on main', { c: '2' })
    git('checkout', '-q', 'feature')

    const range = rangeOf(join(dir, 'atlas'), { since: 'main' })
    expect(range).toMatchObject({ before: { sha: theirs }, start: base, name: 'main', all: 5, dirty: [] })
    expect(range.note).toMatch(/main has commits that this checkout does not have/)
    expect(range.steps.map((s) => [s.subject, s.returns])).toEqual([['one', false], ["Merge branch 'main' into feature", true], ['two', false]])
    expect(rangeOf(join(dir, 'atlas'), { since: base, paths: ['c'] }).steps.map((s) => s.subject)).toEqual(["Merge branch 'main' into feature"])
    expect(() => rangeOf(join(dir, 'atlas'), { since: base, paths: ['d'] })).toThrow(/None of the 5 commits .* touches history\.paths/)
    expect(() => rangeOf(join(dir, 'atlas'), { since: 'HEAD' })).toThrow(/nothing is changed and not committed/)
    writeFileSync(join(dir, 'atlas/atlas.config.mjs'), '// mine')
    expect(() => rangeOf(join(dir, 'atlas'), { since: 'HEAD' })).toThrow(/nothing is changed and not committed/)
    writeFileSync(join(dir, 'b'), '3')
    expect(rangeOf(join(dir, 'atlas'), { since: 'HEAD' })).toMatchObject({ steps: [], dirty: ['b'] })
    expect(() => rangeOf(dir, { since: 'main' })).toThrow(/a folder of its own/)
    expect(() => rangeOf(tmp, { since: 'main' })).toThrow(/not in a git repository/)
  })

  test('the search finds what looking at every commit would find', async () => {
    let seed = 7
    const random = (/** @type {number} */ n) => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 200; round++) {
      const last = 1 + random(12)
      // How each screen looks in each state; a look never comes back.
      const screens = Array.from({ length: 1 + random(5) }, (_, name) => {
        let look = 0
        return { name, looks: Array.from({ length: last + 1 }, (_, i) => (i && !random(4) ? ++look : look)) }
      })
      const dead = new Set(Array.from({ length: last - 1 }, (_, i) => i + 1).filter(() => !random(4)))
      const items = screens.filter((s) => s.looks[0] !== s.looks[last])
      /** @type {Map<typeof items[0], import('../src/trace.mjs').Stretch[]>} */
      const found = new Map()
      /** @type {number[]} */
      const visited = []
      await search({
        items, last, found,
        visit: async (at, here, left) => {
          expect(here.length).toBeGreaterThan(0)
          expect(left).toBeLessThan(last - visited.length)
          visited.push(at)
        },
        same: async (s, a, b) => (dead.has(b) ? LOST : s.looks[a] === s.looks[b]),
      })
      expect(new Set(visited).size).toBe(visited.length)
      const alive = Array.from({ length: last + 1 }, (_, i) => i).filter((i) => !dead.has(i))
      for (const s of items)
        expect(found.get(s)).toEqual(alive.slice(1).map((to, i) => ({ from: alive[i], to })).filter(({ from, to }) => s.looks[from] !== s.looks[to]))
    }
  })

  test('one change among many commits takes few captures', async () => {
    const found = new Map()
    let n = 0
    await search({ items: ['x'], last: 100, found, visit: async () => void n++, same: async (_, a, b) => a < 37 === b < 37 })
    expect(found.get('x')).toEqual([{ from: 36, to: 37 }])
    expect(n).toBeLessThan(9)
  })
})

describe('a screen nobody could get to before', () => {
  const screen = (/** @type {string} */ id) => ({ id: `${id}--phone`, screen: id, device: 'phone', journey: 'walk', n: id === 'one' ? 0 : 1, shot: 'same.webp' })
  /** A capture of a state in which the walk gets to its second screen, or breaks off before it. */
  const state = (/** @type {boolean} */ whole) => /** @type {any} */ ({ dir: tmp, atlas: { screens: [screen('one'), ...(whole ? [screen('two')] : [])], failed: whole ? [] : [{ journey: 'walk', device: 'phone', error: 'timeout' }] } })
  test.each([1, 3, 6, 8])('came with the commit that led to it: %d', async (first) => {
    const states = Array.from({ length: 9 }, (_, i) => (i === 0 ? state(false) : i === 8 ? state(true) : null))
    writeFileSync(join(tmp, 'same.webp'), '')
    const found = new Map()
    const items = [{ screen: 'two--phone' }]
    const diff = /** @type {any} */ ({ screens: [{ id: 'two--phone', state: 'new', changed: 100, unreached: true }] })
    // One commit does not even start: that says nothing about the way.
    await trace({ diff, first: states[0], last: states[8], states, dir: tmp, found, items, take: async (at) => (first === 1 && at === 4 ? null : state(at >= first)) })
    expect(found.get(items[0])).toEqual([{ from: first - 1, to: first }])
  })
})

describe('what a capture was made from', () => {
  test('any file of the config counts, captures and packages do not, and a whole repository is no config', () => {
    const dir = join(tmp, 'key/atlas')
    mkdirSync(join(dir, 'lib'), { recursive: true })
    const file = join(dir, 'atlas.config.mjs')
    writeFileSync(file, '1')
    const first = keyOf(file)
    expect(first).toMatch(/^[0-9a-f]{16}$/)
    for (const other of ['.out', '.out-12345678', 'node_modules']) {
      mkdirSync(join(dir, other))
      writeFileSync(join(dir, other, 'x'), 'x')
    }
    expect(keyOf(file)).toBe(first)
    writeFileSync(join(dir, 'lib/seed.mjs'), '1')
    expect(keyOf(file)).not.toBe(first)
    mkdirSync(join(dir, '.git'))
    expect(keyOf(file)).toBe(null)
  })
})

test('a capture is out of date when a file changed that only history.copy names, or a text', () => {
  const { dir, commit, write } = repository(join(tmp, 'given'))
  commit('a', { '.gitignore': '.env\natlas/.out*/', 'atlas/atlas.config.mjs': '1', 'page.md': 'one' })
  write({ '.env': 'FLAG=0', 'data/db': '0' })
  const [file, out, copy] = [join(dir, 'atlas/atlas.config.mjs'), join(dir, 'atlas/.out'), ['.env', 'data']]
  const made = remember(file, copy)
  const capturedAt = new Date().toISOString()
  write({ 'atlas/.out/atlas.json': JSON.stringify({ capturedAt, failed: [], screens: [] }) })
  made(out, capturedAt)
  expect(isCurrent(out, file, copy)).toBe(true)
  // A folder is the app's data, and the app itself writes to it.
  write({ 'data/db': '1' })
  expect(givenOf(file, copy)).toBe(givenOf(file, ['.env']))
  write({ '.env': 'FLAG=1' })
  expect(isCurrent(out, file, copy)).toBe(false)
  write({ '.env': 'FLAG=0' })
  expect(isCurrent(out, file, copy)).toBe(true)
  write({ 'page.md': 'two' })
  expect(rangeOf(join(dir, 'atlas'), { since: 'HEAD' }).dirty).toContain('page.md')
})

describe('the copy', () => {
  test('knows how the project installs its packages', () => {
    const dir = join(tmp, 'locks')
    mkdirSync(dir)
    expect(installIn(dir)).toBe(null)
    for (const [file, text, command] of [['bun.lock', '', /^bun install/], ['yarn.lock', '# yarn lockfile v1', /^yarn install --frozen/], ['yarn.lock', '__metadata:\n', /--immutable/], ['package-lock.json', '{}', /^npm ci/], ['pnpm-lock.yaml', '', /^pnpm install --frozen/]]) {
      writeFileSync(join(dir, String(file)), String(text))
      expect(installIn(dir)).toMatch(command)
    }
  })

  test('nothing in the environment leads back to the checkout', () => {
    const from = join(tmp, 'here')
    mkdirSync(from)
    const other = `${from}-too`
    const env = moved({ PATH: ['/bin', join(from, 'node_modules/.bin'), other].join(';'), HERE: from, NONE: undefined }, from, '/copy')
    expect(env.HERE).toBe('/copy')
    expect(env.PATH?.split(';')).toEqual(['/bin', expect.stringMatching(/^\/copy[\\/]node_modules[\\/]\.bin$/), other])
  })

  test('installs what the config says for each commit, takes the config of today, and leaves no build behind', async () => {
    const { dir, git, commit, write } = repository(join(tmp, 'packages'))
    write({ '.gitignore': 'built\nnode_modules\n.env\n' })
    commit('a', { 'app.js': '1', 'yarn.lock': 'one', 'atlas/atlas.config.mjs': 'old', 'atlas/gone.mjs': 'old' })
    const a = git('rev-parse', 'HEAD')
    commit('b', { 'app.js': '2' })
    const b = git('rev-parse', 'HEAD')
    commit('c', { 'yarn.lock': 'two' })
    const c = git('rev-parse', 'HEAD')
    rmSync(join(dir, 'atlas/gone.mjs'))
    write({ 'atlas/atlas.config.mjs': 'today', '.env': 'KEY=1', 'atlas/.out/atlas.json': '{}' })
    const install = `node -e "const f=require('fs');f.mkdirSync('node_modules',{recursive:true});f.appendFileSync('node_modules/log','x')"`
    // As in a git hook: this must not lead the copy's git to the user's index.
    process.env.GIT_DIR = join(dir, '.git')
    process.env.GIT_INDEX_FILE = join(dir, '.git/index')
    const copy = new Elsewhere({ top: dir, file: join(dir, 'atlas/atlas.config.mjs'), cwd: dir, history: { install, copy: ['.env'] }, log: () => {} })
    try {
      await copy.goTo(a)
      const read = (/** @type {string} */ f) => (existsSync(join(copy.repo, f)) ? readFileSync(join(copy.repo, f), 'utf8') : null)
      expect(['app.js', 'atlas/atlas.config.mjs', 'atlas/gone.mjs', '.env', 'atlas/.out/atlas.json', 'node_modules/log'].map(read)).toEqual(['1', 'today', null, 'KEY=1', null, 'x'])
      mkdirSync(join(copy.repo, 'built'))
      writeFileSync(join(copy.repo, 'app.js'), 'by a build')
      await copy.goTo(b)
      // Nobody knows what a command of the project depends on.
      expect(['app.js', 'atlas/atlas.config.mjs', 'node_modules/log', 'built'].map(read)).toEqual(['2', 'today', 'xx', null])
      await copy.goTo(c)
      expect(read('node_modules/log')).toBe('xxx')
    } finally {
      delete process.env.GIT_DIR
      delete process.env.GIT_INDEX_FILE
      await copy.close()
    }
    expect(copy.dir).toBe(null)
    expect(git('status', '--porcelain').split('\n').map((l) => l.trim())).toEqual(['M atlas/atlas.config.mjs', 'D atlas/gone.mjs', '?? atlas/.out/'])
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).not.toBe('HEAD')
  })

  test('installs by the lockfile only when that changed, whatever its folder is called, or when the config lost its packages', async () => {
    const { dir, git, commit, write } = repository(join(tmp, 'by lockfile'))
    const at = [commit('a', { 'Büro/yarn.lock': 'one', 'Büro/package.json': '{}' }), commit('b', { 'Büro/app.js': '2' }), commit('c', { 'Büro/yarn.lock': 'two' })].map((s) => git('rev-parse', s))
    write({ 'Büro/atlas/atlas.config.mjs': 'today' })
    const copy = new Elsewhere({ top: dir, file: join(dir, 'Büro/atlas/atlas.config.mjs'), cwd: dir, log: () => {} })
    let runs = 0
    const bin = join(tmp, 'fake-bin')
    mkdirSync(bin)
    const js = join(bin, 'yarn.mjs')
    writeFileSync(js, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(join(tmp, 'yarn-runs'))}, 'x')`)
    writeFileSync(join(bin, 'yarn.cmd'), `@node "${js}"\r\n`)
    writeFileSync(join(bin, 'yarn'), `#!/bin/sh\nexec node "${js}"\n`, { mode: 0o755 })
    const [path] = Object.keys(process.env).filter((k) => /^path$/i.test(k))
    const was = process.env[path]
    process.env[path] = `${bin}${process.platform === 'win32' ? ';' : ':'}${was}`
    try {
      for (const [i, n] of [[0, 1], [1, 1], [2, 2]]) {
        await copy.goTo(at[i])
        runs = readFileSync(join(tmp, 'yarn-runs'), 'utf8').length
        expect(runs).toBe(n)
      }
    } finally {
      process.env[path] = was
      await copy.close()
    }
  })

  test('with npm and the same lockfile, runs what the project runs itself and leaves the packages', async () => {
    const { dir, git, commit, write } = repository(join(tmp, 'npm'))
    const pkg = (/** @type {string} */ version) => JSON.stringify({ name: 'x', version: '1.0.0', scripts: { prepare: `node -e "require('fs').mkdirSync('node_modules',{recursive:true});require('fs').writeFileSync('node_modules/made','${version}')"` } })
    const lock = (/** @type {string} */ note) => JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'x', version: '1.0.0', license: note } } })
    const at = [commit('a', { 'package.json': pkg('one'), 'package-lock.json': lock('a') }), commit('b', { 'package.json': pkg('two') }), commit('c', { 'package-lock.json': lock('b') })].map((s) => git('rev-parse', s))
    write({ 'atlas/atlas.config.mjs': '' })
    const copy = new Elsewhere({ top: dir, file: join(dir, 'atlas/atlas.config.mjs'), cwd: dir, log: () => {} })
    try {
      await copy.goTo(at[0])
      const modules = join(copy.repo, 'node_modules')
      expect(readFileSync(join(modules, 'made'), 'utf8')).toBe('one')
      writeFileSync(join(modules, 'package'), '')
      await copy.goTo(at[1])
      expect(readFileSync(join(modules, 'made'), 'utf8')).toBe('two')
      expect(existsSync(join(modules, 'package'))).toBe(true)
      await copy.goTo(at[2])
      expect(existsSync(join(modules, 'package'))).toBe(false)
    } finally {
      await copy.close()
    }
  })

  test('a link where an earlier commit had the folder of the config is replaced, and what it leads to stays', async () => {
    const { dir, git, commit, write } = repository(join(tmp, 'linked'))
    const elsewhere = join(tmp, 'elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'precious.txt'), 'mine')
    commit('a', { 'app.js': '1' })
    // Git's own way to a link, which works where the system allows none. There it is a file with the address in it.
    writeFileSync(join(tmp, 'address'), elsewhere.replaceAll('\\', '/'))
    const blob = git('hash-object', '-w', join(tmp, 'address'))
    for (const name of ['atlas', 'data']) git('update-index', '--add', '--cacheinfo', `120000,${blob},${name}`)
    git('commit', '-q', '-m', 'b')
    const b = git('rev-parse', 'HEAD')
    git('rm', '-q', '-r', '--cached', 'atlas', 'data')
    write({ 'atlas/atlas.config.mjs': 'today', 'data/x': 'x' })
    const copy = new Elsewhere({ top: dir, file: join(dir, 'atlas/atlas.config.mjs'), cwd: dir, history: { install: false, copy: ['data/x'] }, log: () => {} })
    try {
      await copy.goTo(b)
      expect(readFileSync(join(copy.repo, 'atlas/atlas.config.mjs'), 'utf8')).toBe('today')
      expect(readFileSync(join(copy.repo, 'data/x'), 'utf8')).toBe('x')
    } finally {
      await copy.close()
    }
    expect(readdirSync(elsewhere)).toEqual(['precious.txt'])
  })

  test('has no link back into the checkout, and reads commits whatever git is set to', async () => {
    const { dir, git, commit, write } = repository(join(tmp, 'links'))
    commit('a', { 'app.js': '1' })
    git('config', 'log.showSignature', 'true')
    write({ 'store/dev.db': 'mine', 'data/x': 'x', 'atlas/atlas.config.mjs': '' })
    try {
      symlinkSync('../store/dev.db', join(dir, 'data/dev.db'))
    } catch {
      // Windows allows it only with the developer mode.
      return
    }
    symlinkSync('../nowhere', join(dir, 'data/dead'))
    const copy = new Elsewhere({ top: dir, file: join(dir, 'atlas/atlas.config.mjs'), cwd: dir, history: { install: false, copy: ['data'] }, log: () => {} })
    try {
      await copy.goTo(git('rev-parse', 'HEAD'))
      writeFileSync(join(copy.repo, 'data/dev.db'), 'theirs')
      expect(readFileSync(join(dir, 'store/dev.db'), 'utf8')).toBe('mine')
      expect(existsSync(join(copy.repo, 'data/dead'))).toBe(false)
    } finally {
      await copy.close()
    }
  })

  test('the option is checked', () => {
    const base = { product: 'x', base: 'http://x', devices: { d: { label: 'D', width: 1, height: 1 } }, areas: [{ id: 'a', name: 'A' }], screens: [{ id: 's', title: 's', area: 'a', group: '', path: '/' }] }
    const wrong = (/** @type {any} */ h) => () => check({ ...base, history: h }, () => {})
    expect(wrong({ install: ['a', 'b'], copy: ['.env', 'a/b'], paths: ['src'] })).not.toThrow()
    expect(wrong({ install: false })).not.toThrow()
    for (const [h, says] of /** @type {[any, RegExp][]} */ ([[[], /history is an object/], [{ install: 3 }, /history\.install/], [{ copy: ['../x'] }, /history\.copy/], [{ copy: ['C:/x'] }, /history\.copy/], [{ paths: 'src' }, /history\.paths/]]))
      expect(wrong(h), JSON.stringify(h)).toThrow(says)
  })
})
