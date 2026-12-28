import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { compare } from '../src/compare.mjs'
import { freePort, startServer } from '../src/engine/ports.mjs'
import { startApp } from './fixtures/app.mjs'

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url))
const VIEWER = fileURLToPath(new URL('../dist/viewer/index.html', import.meta.url))

/** @type {Awaited<ReturnType<typeof startApp>>} */
let app
/** @type {string} */
let tmp
beforeAll(async () => {
  app = await startApp()
  tmp = mkdtempSync(join(tmpdir(), 'atlas-cli-'))
  mkdirSync(join(tmp, 'atlas'))
  const screens = (/** @type {string[]} */ ids) => ids.map((id) => ({ id, title: id, area: 'main', group: 'G', path: `/${id}` }))
  const config = (/** @type {string[]} */ ids) => `export default ${JSON.stringify({ product: 'Fixture', base: app.base, audit: false, devices: { phone: { label: 'Phone', width: 390, height: 600, touch: true } }, areas: [{ id: 'main', name: 'Main' }], screens: screens(ids) })}`
  writeFileSync(join(tmp, 'atlas/atlas.config.mjs'), config(['welcome', 'login']))
  writeFileSync(join(tmp, 'atlas/later.mjs'), config(['welcome', 'shop']))
  writeFileSync(join(tmp, 'atlas/broken.mjs'), 'export default {\n  nope\n  yes: 1 }')
  writeFileSync(join(tmp, 'atlas/empty.mjs'), 'export const product = 1')
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10 })
})

const atlas = (/** @type {string[]} */ ...args) =>
  new Promise((/** @type {(r: { code: number | null, text: string }) => void} */ done) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: tmp })
    let text = ''
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (text += d))
    p.on('exit', (code) => done({ code, text }))
  })

describe('the command line', () => {
  test('says what to do instead of showing a stack', async () => {
    for (const [args, says] of /** @type {[string[], RegExp][]} */ ([
      [['capture', '--config', 'no.mjs'], /There is no config at .*no\.mjs/],
      [['capture', '--config', 'atlas/broken.mjs'], /could not be loaded:[\s\S]*broken\.mjs:3/],
      [['capture', '--config', 'atlas/empty.mjs'], /has no default export/],
      [['history', '--config', 'atlas/empty.mjs'], /has no default export/],
      [['install', 'firefox'], /atlas install takes no firefox/],
      [['capture', '--workers', 'many'], /--workers is a whole number/],
      [['capture', '--wrong'], /atlas capture \[filter/],
      [['capture', '--since', 'main'], /has no start\(\)/],
      [['capture', '--to', 'main'], /--to needs --since/],
      [['steady', '--since', 'main'], /Unknown option '--since'/],
      [['view', 'nowhere'], /There is no atlas in .*nowhere/],
      [['compare'], /Which atlas is the earlier one/],
      [['compare', 'nowhere'], /There is no atlas in .*nowhere/],
      [['steady', '--out', 'nowhere'], /There is no atlas in .*nowhere/],
      [['skill', 'here'], /Name the folder with --to/],
      [['dance'], /There is no command dance/],
    ])) {
      const { code, text } = await atlas(...args)
      expect(text, args.join(' ')).toMatch(says)
      expect(code, args.join(' ')).toBe(1)
      if (!args.includes('atlas/broken.mjs')) expect(text).not.toMatch(/\n\s+at /)
    }
    for (const args of [['capture', '--help'], ['view', '-h'], ['compare', '--help']]) expect(await atlas(...args)).toMatchObject({ code: 0, text: expect.stringContaining('atlas view') })
    expect(await atlas()).toMatchObject({ code: 0, text: expect.stringContaining('atlas view') })
    expect((await atlas('--version')).text.trim()).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  })

  test('capture, compare, view', async () => {
    const first = await atlas('capture')
    expect(first.text).toContain('2 screens captured')
    expect(first.text).toContain('Look at it: npx atlas view\n')
    expect(first.code).toBe(0)
    const [out, was] = [join(tmp, 'atlas/.out'), join(tmp, 'was')]
    cpSync(out, was, { recursive: true })
    expect((await atlas('capture', '--config', 'atlas/later.mjs')).code).toBe(0)
    expect((await compare(was, out)).screens).toEqual([
      { id: 'welcome--phone', state: 'same', changed: 0 },
      { id: 'shop--phone', state: 'new', changed: 100 },
      { id: 'login--phone', state: 'removed', changed: 100 },
    ])
    expect((await atlas('compare', 'was')).text).toContain('0 changed, 1 new, 1 removed, 1 the same')

    if (!existsSync(VIEWER)) return expect((await atlas('view')).text).toContain('has not been built')
    rmSync(join(out, 'diff.json'))
    const p = spawn(process.execPath, [CLI, 'view', '--before', 'was'], { cwd: tmp })
    try {
      const url = await new Promise((/** @type {(url: string) => void} */ done, fail) => {
        let text = ''
        p.stdout.on('data', (d) => {
          const m = /http:\S+/.exec((text += d))
          if (m) done(m[0])
        })
        p.on('exit', () => fail(new Error(text)))
      })
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?before=\/before\/$/)
      for (const path of ['/', '/atlas/atlas.json', '/atlas/diff.json', '/before/atlas.json']) expect((await fetch(new URL(path, url))).status, path).toBe(200)
      expect(JSON.parse(readFileSync(join(out, 'diff.json'), 'utf8')).screens).toHaveLength(3)
      expect((await atlas('view', '--port', new URL(url).port)).text).toMatch(/Port \d+ is taken/)
    } finally {
      p.kill()
    }
  })

  test('a damaged atlas is named, without a stack', async () => {
    const whole = JSON.parse(readFileSync(join(tmp, 'was/atlas.json'), 'utf8'))
    for (const [text, says] of /** @type {[string, RegExp][]} */ ([
      ['{"format":"atlas/2"}', /areas is not a list/],
      ['{ nope', /cannot be read/],
      ['{"format":"atlas/9"}', /not atlas\/2/],
      [JSON.stringify({ ...whole, screens: [null] }), /screens is not a list of objects/],
    ])) {
      mkdirSync(join(tmp, 'bad'), { recursive: true })
      writeFileSync(join(tmp, 'bad/atlas.json'), text)
      for (const args of [['compare', 'bad', 'was'], ['view', 'bad'], ['view', 'was', '--before', 'bad']]) {
        const r = await atlas(...args)
        expect(r.text, args.join(' ')).toMatch(says)
        expect(r.text).not.toMatch(/\n\s+at /)
        expect(r.code).toBe(1)
      }
    }
    cpSync(join(tmp, 'was'), join(tmp, 'holes'), { recursive: true })
    rmSync(join(tmp, 'holes/screens/login--phone/shot.webp'))
    const r = await atlas('compare', 'was', 'holes')
    expect(r).toMatchObject({ code: 1, text: expect.stringMatching(/login--phone: its picture in .*holes is missing or damaged/) })
    expect(r.text).not.toMatch(/\n\s+at /)
  })

  test('a changed picture is measured', async () => {
    const [a, b] = [join(tmp, 'was'), join(tmp, 'swapped')]
    cpSync(a, b, { recursive: true })
    cpSync(join(a, 'screens/login--phone/shot.webp'), join(b, 'screens/welcome--phone/shot.webp'))
    const { screens } = await compare(a, b)
    const welcome = screens.find((s) => s.id === 'welcome--phone')
    expect(welcome?.state).toBe('changed')
    expect(welcome?.changed).toBeGreaterThan(0.05)
    expect(welcome?.changed).toBeLessThan(50)
  })
})

describe('steady', () => {
  const file = () => join(tmp, 'steady/atlas/atlas.config.mjs')
  const write = (/** @type {any} */ o) => writeFileSync(file(), `export default ${JSON.stringify({
    product: 'Fixture', base: app.base, audit: false, devices: { phone: { label: 'Phone', width: 390, height: 600 } }, areas: [{ id: 'main', name: 'Main' }],
    screens: ['names', 'stamp', 'shop'].map((id) => ({ id, title: id, area: 'main', group: 'G', path: `/${id}` })), ...o,
  })}`)
  const git = (/** @type {string[]} */ ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...a], { cwd: join(tmp, 'steady'), stdio: 'pipe' })

  test('names what differs, changes nothing, and is content once the config says it', async () => {
    mkdirSync(join(tmp, 'steady/atlas'), { recursive: true })
    write({})
    const args = ['--config', 'steady/atlas/atlas.config.mjs']
    expect((await atlas('capture', ...args)).code).toBe(0)
    const out = join(tmp, 'steady/atlas/.out')
    const before = readFileSync(join(out, 'atlas.json'), 'utf8')
    const files = readdirSync(out, { recursive: true }).sort()

    const first = await atlas('steady', ...args)
    expect(first.text).toMatch(/1 of 3 screens differ although nothing changed/)
    expect(first.text).toMatch(/\.guest-name\s+on names--phone\n\s+"Guest number \d+" → "Guest number \d+"/)
    expect(first.text).toContain("varies: ['.guest-name']")
    expect(first.code).toBe(1)
    expect(await atlas('steady', 'shop', ...args)).toMatchObject({ code: 0, text: expect.stringContaining('0 of 1 screens differ') })

    // Only the second capture has the box: enough.
    write({ varies: ['.guest-name'] })
    expect(await atlas('steady', ...args)).toMatchObject({ code: 0, text: expect.stringContaining('0 of 3 screens differ') })
    expect(readFileSync(join(out, 'atlas.json'), 'utf8')).toBe(before)
    expect(readdirSync(out, { recursive: true }).sort()).toEqual(files)
  })

  test('refuses when the app was changed since, but not for the config', async () => {
    git('init', '-q')
    writeFileSync(join(tmp, 'steady/.gitignore'), 'atlas/.out/')
    writeFileSync(join(tmp, 'steady/app.js'), '1')
    git('add', '.')
    git('commit', '-qm', 'app')
    write({ varies: ['.guest-name'] })
    const args = ['shop', '--config', 'steady/atlas/atlas.config.mjs']
    expect((await atlas('capture', args[1], args[2])).code).toBe(0)
    write({ varies: ['.guest-name', '.more'] })
    expect((await atlas('steady', ...args)).code).toBe(0)
    writeFileSync(join(tmp, 'steady/app.js'), '2')
    writeFileSync(join(tmp, 'steady/new.js'), '3')
    const r = await atlas('steady', ...args)
    expect(r).toMatchObject({ code: 1, text: expect.stringMatching(/has changed since[\s\S]*app\.js[\s\S]*new\.js/) })
    expect(r.text).not.toMatch(/\n\s+at /)
    // Committed is not undone.
    git('add', '.')
    git('commit', '-qm', 'more')
    expect((await atlas('steady', ...args)).text).toMatch(/has changed since/)
  })
})

describe('a server of one’s own', () => {
  test('starts, answers and is gone afterwards; never takes over another', async () => {
    const port = await freePort()
    const url = `http://127.0.0.1:${port}/`
    const file = join(tmp, 'server.mjs')
    writeFileSync(file, `import{createServer}from'node:http';createServer((q,s)=>s.end('mine')).listen(process.env.PORT,'127.0.0.1')`)
    const s = await startServer(`node "${file}"`, { url, env: { PORT: String(port) } })
    expect(await (await fetch(url)).text()).toBe('mine')
    await expect(startServer('node -e 0', { url })).rejects.toThrow(/already running/)
    s.stop()
    await expect.poll(() => fetch(url).then(() => 'up', () => 'down'), { timeout: 5000 }).toBe('down')
    await expect(startServer('node -e "console.log(1234);process.exit(3)"', { url })).rejects.toThrow(/The server stopped[\s\S]*1234/)
    const six = `import{createServer}from'node:http';createServer((q,s)=>s.end('six')).listen(${port},'::1')`
    writeFileSync(file, six)
    await expect(startServer(`node "${file}"`, { url, seconds: 60 })).rejects.toThrow(/answers at http:\/\/\[::1\]:\d+\/, not at http:\/\/127\.0\.0\.1[\s\S]*--host 127\.0\.0\.1/)
    // The port was free when asked and is taken now.
    const other = createServer().listen(0, '127.0.0.1')
    expect(await freePort()).not.toBe(/** @type {any} */ (other.address())?.port)
    other.close()
    // On Windows 127.0.0.1 is still to be had when a server on all addresses has the port.
    const everywhere = createServer().listen(await freePort(), '0.0.0.0')
    expect(await freePort()).not.toBe(/** @type {any} */ (everywhere.address())?.port)
    everywhere.close()
    // Asked twice before anybody listens: a server may take a while.
    const [one, two] = [await freePort(), await freePort()]
    expect(two).toBeGreaterThan(one)
  })
})
