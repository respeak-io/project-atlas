import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { installSkill } from '../src/skill.mjs'

const SOURCE = fileURLToPath(new URL('../skill', import.meta.url))

/** @type {string} */
let tmp
/** @type {string} */
let to
/** @type {string} */
let page
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'atlas-skill-'))
  to = join(tmp, '.claude/skills/project-atlas')
  page = join(to, 'SKILL.md')
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const text = () => readFileSync(page, 'utf8')
/** What an earlier version of the package would have left. */
const older = async () => {
  const { createHash } = await import('node:crypto')
  const body = '---\nname: project-atlas\ndescription: old\n---\n\nOld words.\n'
  mkdirSync(to, { recursive: true })
  writeFileSync(page, `${body}\n<!-- atlas skill ${createHash('sha256').update(body).digest('hex').slice(0, 16)}: x -->\n`)
}

describe('installing the skill', () => {
  test('copies it and creates nothing else', () => {
    expect(installSkill({ to })).toContain(to)
    expect(text().startsWith(readFileSync(join(SOURCE, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n'))).toBe(true)
    expect(readdirSync(to, { recursive: true }).sort()).toEqual(readdirSync(SOURCE, { recursive: true }).sort())
    expect(readdirSync(tmp)).toEqual(['.claude'])
    expect(readdirSync(join(tmp, '.claude/skills'))).toEqual(['project-atlas'])
  })

  test('a second time changes nothing', () => {
    installSkill({ to })
    const first = text()
    expect(installSkill({ to })).toMatch(/up to date/)
    expect(text()).toBe(first)
  })

  test('replaces an earlier version', async () => {
    await older()
    installSkill({ to })
    expect(text()).not.toContain('Old words')
  })

  test('keeps a file that was edited, and says where the new one is', async () => {
    await older()
    writeFileSync(page, text().replace('Old words', 'My words'))
    const said = installSkill({ to })
    expect(said).toMatch(/SKILL\.md was edited by hand/)
    expect(said).toContain(join(SOURCE, 'SKILL.md'))
    expect(text()).toContain('My words')
    rmSync(page)
    installSkill({ to })
    expect(text()).not.toContain('My words')
  })

  test('something added below the mark is an edit too', async () => {
    await older()
    writeFileSync(page, `${text()}\nMy addition.\n`)
    expect(installSkill({ to })).toMatch(/edited by hand/)
    expect(text()).toContain('My addition')
  })

  test('line endings are not an edit', async () => {
    await older()
    writeFileSync(page, text().replace(/\n/g, '\r\n'))
    expect(installSkill({ to })).not.toMatch(/edited/)
    expect(text()).not.toContain('Old words')
  })

  test('leaves everybody else alone', () => {
    mkdirSync(to, { recursive: true })
    writeFileSync(join(to, 'notes.txt'), 'mine')
    expect(() => installSkill({ to })).toThrow(/is not the project-atlas skill/)
    writeFileSync(page, '---\nname: other\ndescription: speaks of name: project-atlas\n---\nname: project-atlas\n')
    expect(() => installSkill({ to })).toThrow(/is not the project-atlas skill/)
    expect(readdirSync(to).sort()).toEqual(['SKILL.md', 'notes.txt'])
    expect(text()).toContain('name: other')
    expect(() => installSkill({ to: join(to, 'notes.txt') })).toThrow(/is a file/)
    expect(() => installSkill({ to: join(tmp, '.claude/skills') })).toThrow(/folder of all skills/)
    expect(() => installSkill({ to: SOURCE })).toThrow(/package's own/)
    expect(existsSync(join(SOURCE, 'SKILL.md'))).toBe(true)
  })

  test('an empty folder is free, and other files in the skill stay', () => {
    mkdirSync(to, { recursive: true })
    installSkill({ to })
    writeFileSync(join(to, 'mine.md'), 'mine')
    installSkill({ to })
    expect(readFileSync(join(to, 'mine.md'), 'utf8')).toBe('mine')
  })
})

describe('the skill', () => {
  const skill = readFileSync(join(SOURCE, 'SKILL.md'), 'utf8')

  test('is short and has the head Claude Code reads', () => {
    expect(skill).toMatch(/^---\r?\nname: project-atlas\r?\ndescription: /)
    expect(skill.split('\n').length).toBeLessThan(200)
    const words = /description: >-\r?\n((?: {2}.*\r?\n)+)/.exec(skill)?.[1] ?? ''
    expect(words.length).toBeGreaterThan(100)
    expect(words.length).toBeLessThanOrEqual(1024)
  })

  test('names only commands the command line has', () => {
    const cli = readFileSync(new URL('../src/cli.mjs', import.meta.url), 'utf8')
    const used = new Set([...skill.matchAll(/(?:^|`)atlas ([a-z]+)/gm)].map((m) => m[1]))
    expect(used.size).toBeGreaterThan(3)
    for (const c of used) expect(cli, c).toContain(`atlas ${c}`)
  })
})
