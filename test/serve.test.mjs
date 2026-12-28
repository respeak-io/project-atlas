import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { serve } from '../src/serve.mjs'

/** @type {string} */
let tmp
/** @type {Awaited<ReturnType<typeof serve>>} */
let server
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'atlas-serve-'))
  for (const d of ['viewer', 'atlas/screens/a', 'atlas-secret']) mkdirSync(join(tmp, d), { recursive: true })
  for (const f of ['viewer/index.html', 'atlas/atlas.json', 'atlas/a.woff2', 'atlas/a ü.png', 'atlas/B.PNG', 'atlas/screens/a/page.html', 'atlas-secret/x.txt', 'secret.txt']) writeFileSync(join(tmp, f), f)
  for (const [to, at] of [['atlas-secret', 'out'], ['atlas/screens', 'in']]) symlinkSync(join(tmp, to), join(tmp, 'atlas', at), 'junction')
  server = await serve({ '/': join(tmp, 'viewer'), '/atlas/': join(tmp, 'atlas') })
})
afterAll(async () => {
  await server.close()
  rmSync(tmp, { recursive: true, force: true })
})

/** fetch() tidies `..` away before it asks; this does not. */
const ask = (/** @type {string} */ path, /** @type {any} */ o = {}) =>
  new Promise((/** @type {(r: { status: number, body: string, headers: any }) => void} */ done, fail) => {
    const { port } = new URL(server.url)
    request({ host: '127.0.0.1', port, path, ...o }, (r) => {
      let body = ''
      r.on('data', (d) => (body += d)).on('end', () => done({ status: r.statusCode ?? 0, body, headers: r.headers }))
    }).on('error', fail).end()
  })

test('longest prefix first, a folder is its index.html', async () => {
  expect(await ask('/')).toMatchObject({ status: 200, body: 'viewer/index.html', headers: { 'content-type': 'text/html; charset=utf-8' } })
  expect(await ask('/atlas/atlas.json?x=1')).toMatchObject({ status: 200, body: 'atlas/atlas.json', headers: { 'content-type': 'application/json' } })
  expect((await ask('/atlas/a%20%C3%BC.png')).status).toBe(200)
  expect((await ask('/atlas/nothing')).status).toBe(404)
  expect((await ask('/atlas/screens/')).status).toBe(404)
})

test('nothing outside its folders', async () => {
  for (const path of ['/../secret.txt', '/atlas/../../secret.txt', '/atlas/%2e%2e/secret.txt', '/atlas/..%2fsecret.txt', '/atlas/..%5csecret.txt', '/atlas/../atlas-secret/x.txt', '/atlas/..%2fatlas-secret/x.txt', '/atlas//etc/passwd', '/atlas/C:/Windows/win.ini']) {
    const r = await ask(path)
    expect(r.status, path).toBeGreaterThanOrEqual(400)
    expect(r.body, path).toBe('')
  }
  expect((await ask('/%')).status).toBe(400)
  expect((await ask('/atlas/a%00b')).status).toBeGreaterThanOrEqual(400)
})

test('a link is followed inside the folder, not out of it', async () => {
  expect(await ask('/atlas/out/x.txt')).toMatchObject({ status: 403, body: '' })
  expect((await ask('/atlas/in/a/page.html')).status).toBe(200)
})

test('a whole drive, and endings in capitals', async () => {
  expect((await ask('/atlas/B.PNG')).headers['content-type']).toBe('image/png')
  const { root } = parse(tmp)
  const whole = await serve({ '/': root })
  try {
    const file = join(tmp, 'viewer/index.html').slice(root.length).replaceAll('\\', '/')
    expect((await fetch(`${whole.url}/${file}`)).status).toBe(200)
  } finally {
    await whole.close()
  }
})

test('only this machine, only reading', async () => {
  expect((await ask('/', { headers: { host: 'evil.example' } })).status).toBe(403)
  expect((await ask('/', { headers: { host: 'localhost.evil.example' } })).status).toBe(403)
  expect((await ask('/', { headers: { host: 'localhost:1' } })).status).toBe(200)
  expect((await ask('/', { method: 'POST' })).status).toBe(405)
  expect(await ask('/', { method: 'HEAD' })).toMatchObject({ status: 200, body: '' })
})

test('fonts may be read by a sandboxed frame, nothing else; a frozen page runs no script', async () => {
  expect((await ask('/atlas/a.woff2')).headers['access-control-allow-origin']).toBe('null')
  expect((await ask('/atlas/atlas.json')).headers['access-control-allow-origin']).toBeUndefined()
  expect((await ask('/atlas/screens/a/page.html')).headers['content-security-policy']).toContain("script-src 'none'")
  // The viewer runs its own, but in no other site's frame.
  expect((await ask('/')).headers['content-security-policy']).toBe("frame-ancestors 'self'")
  expect((await ask('/atlas/screens/a/page.html')).headers['content-security-policy']).toContain("frame-ancestors 'self'")
  expect((await ask('/atlas/atlas.json')).headers['content-security-policy']).toBeUndefined()
})
