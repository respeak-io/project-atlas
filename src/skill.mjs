/** `atlas skill`: copies the agent skill of this package to where Claude Code looks for skills. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Problem } from './problem.mjs'
import { writeWhole } from './write.mjs'

const SOURCE = fileURLToPath(new URL('../skill', import.meta.url))
const NAME = 'project-atlas'

// Every installed file ends with the sum of its own text. Without it, a file somebody edited and one
// from an earlier version of the package look the same.
const STAMP = /\n<!-- atlas skill ([0-9a-f]{16}): .*-->\s*$/
const sum = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const stamped = (/** @type {string} */ text) => `${text}\n<!-- atlas skill ${sum(text)}: written by the package, which leaves the file alone once it is edited -->\n`
const read = (/** @type {string} */ file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

/** @param {string} text @returns {{ body: string, edited: boolean }} */
function look(text) {
  const mark = STAMP.exec(text)
  const body = mark ? text.slice(0, mark.index) : text
  return { body, edited: mark?.[1] !== sum(body) }
}

/** @param {string} dir */
function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(dir.length + 1))
    .sort()
}

/** Is this folder free, or this very skill? Anybody else's stays as it is. @param {string} to */
function refuseOthers(to) {
  if (basename(to) === 'skills') throw new Problem(`${to} is the folder of all skills. Name one inside it: ${join(to, NAME)}`)
  if (!existsSync(to)) return
  if (!statSync(to).isDirectory()) throw new Problem(`${to} is a file, not a folder.`)
  if (realpathSync(to) === realpathSync(SOURCE)) throw new Problem(`${to} is the package's own copy of the skill. There is nothing to install.`)
  if (!readdirSync(to).length) return
  const page = join(to, 'SKILL.md')
  const head = existsSync(page) ? /^---\n([\s\S]*?)\n---/.exec(read(page))?.[1] : undefined
  if (!head || !new RegExp(`^name:\\s*["']?${NAME}["']?\\s*$`, 'm').test(head)) throw new Problem(`${to} is not the ${NAME} skill, so it stays as it is. Choose another folder with --to.`)
}

/**
 * @param {{ to?: string }} [o] `to`: the skill's own folder, default the one for all projects of this person
 * @returns {string} what to print
 */
export function installSkill({ to } = {}) {
  const dir = resolve(to ?? join(homedir(), '.claude/skills', NAME))
  refuseOthers(dir)
  /** @type {string[]} */
  const written = []
  /** @type {string[]} */
  const kept = []
  for (const name of files(SOURCE)) {
    const [from, file] = [join(SOURCE, name), join(dir, name)]
    const text = read(from)
    const there = existsSync(file) ? look(read(file)) : null
    if (there?.body.trimEnd() === text.trimEnd()) continue
    if (there?.edited) {
      kept.push(name)
      continue
    }
    mkdirSync(dirname(file), { recursive: true })
    writeWhole(file, stamped(text))
    written.push(name)
  }
  const lines = [written.length ? `The skill ${NAME} is in ${dir}.${basename(dirname(dir)) === 'skills' ? ' New sessions of Claude Code find it there.' : ''}` : kept.length ? `Nothing was changed in ${dir}.` : `The skill ${NAME} in ${dir} is up to date.`]
  for (const name of kept)
    lines.push(`${name} was edited by hand and stays as it is. The package's version: ${join(SOURCE, name)}\n  To take that one instead, delete ${join(dir, name)} and run this again.`)
  return lines.join('\n')
}
