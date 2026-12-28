/**
 * What a capture was made from, in `made.json` beside its atlas.json. It says whether the capture still
 * shows what a new one would show. Written after a full run only: a filtered one leaves older pictures.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitPath, isOutput } from './elsewhere.mjs'
import { changedSince } from './steady.mjs'
import { writeWhole } from './write.mjs'

const FILE = 'made.json'
const ENGINE = fileURLToPath(new URL('./engine', import.meta.url))

/**
 * @typedef {{ capturedAt: string, begun: string, key: string, tree: string | null, given?: string | null }} Made
 *   `begun`: files written from then on may be newer than the pictures. `key`: the config and the engine.
 *   `tree`: the commit, and which files were not as in it. `given`: files git does not know, see `givenOf`.
 */

/** @param {string} dir @returns {string[]} */
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
  const path = join(dir, f.name)
  if (isOutput(path)) return []
  return f.isDirectory() ? files(path) : statSync(path, { throwIfNoEntry: false })?.isFile() ? [path] : []
})

/** A folder with more in it than this, in bytes, is the app's and not only the config's. */
const LARGE = 5e7

/** Two captures with the same key were taken in the same way. Null when that cannot be told. @param {string} file the config @returns {string | null} */
export function keyOf(file) {
  const hash = createHash('sha256').update(basename(file))
  let left = LARGE
  try {
    if (existsSync(join(dirname(file), '.git'))) return null
    for (const dir of [dirname(file), ENGINE])
      for (const f of files(dir).sort()) {
        if ((left -= statSync(f).size) < 0) return null
        hash.update(`\0${relative(dir, f).replaceAll('\\', '/')}\0`).update(readFileSync(f))
      }
  } catch {
    return null
  }
  return hash.digest('hex').slice(0, 16)
}

/** The commit and the names of all files outside the config's folder that are not as in it. @param {string} root the config's folder */
function treeOf(root) {
  try {
    const top = git(root, 'rev-parse', '--show-toplevel')
    const own = gitPath(top, root)
    return createHash('sha256').update(git(root, 'rev-parse', 'HEAD')).update(git(top, 'status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--', '.', ...(own ? [`:(exclude,literal)${own}`] : []))).digest('hex').slice(0, 16)
  } catch {
    return null
  }
}

/**
 * What is in the files of `history.copy`, a .env for instance. Folders are left out: they are the app's data.
 * @param {string} file the config @param {string[]} [copy] @returns {string | null}
 */
export function givenOf(file, copy = []) {
  try {
    const top = git(dirname(file), 'rev-parse', '--show-toplevel')
    const known = copy.map((f) => join(top, f)).filter((f) => statSync(f, { throwIfNoEntry: false })?.isFile())
    if (!known.length) return null
    const hash = createHash('sha256')
    for (const f of known) hash.update(`\0${relative(top, f).replaceAll('\\', '/')}\0`).update(readFileSync(f))
    return hash.digest('hex').slice(0, 16)
  } catch {
    return null
  }
}

/** Call it before a capture, and what it answers with after one that ran in full. @param {string} file the config @param {string[]} [copy] */
export function remember(file, copy) {
  const begun = new Date().toISOString()
  const [key, tree, given] = [keyOf(file), treeOf(dirname(file)), givenOf(file, copy)]
  return (/** @type {string} */ out, /** @type {string} */ capturedAt) => {
    // Somebody worked on it meanwhile: some pictures are from before, some from after.
    if (!key || keyOf(file) !== key || treeOf(dirname(file)) !== tree) return
    writeWhole(join(out, FILE), JSON.stringify(/** @type {Made} */ ({ capturedAt, begun, key, tree, given })))
  }
}

/** Whether a capture is a full one, made with the config as it is now. @param {string} out @param {string | null} key @param {string | null} [given] @returns {Made | null} */
export function madeWith(out, key, given = null) {
  try {
    const [made, atlas] = [FILE, 'atlas.json'].map((f) => JSON.parse(readFileSync(join(out, f), 'utf8')))
    return key && made.key === key && (made.given ?? null) === given && made.capturedAt === atlas.capturedAt ? made : null
  } catch {
    return null
  }
}

/** Whether a capture shows this checkout as it is now, without journeys that broke off. @param {string} out @param {string} file the config @param {string[]} [copy] */
export function isCurrent(out, file, copy) {
  const made = madeWith(out, keyOf(file), givenOf(file, copy))
  if (!made?.tree || made.tree !== treeOf(dirname(file))) return false
  const atlas = JSON.parse(readFileSync(join(out, 'atlas.json'), 'utf8'))
  return !atlas.failed.length && !changedSince({ ...atlas, capturedAt: made.begun }, realpathSync.native(dirname(file))).length
}
