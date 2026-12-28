/** Files that are either the old one or the new one, never half of either. */
import { renameSync, writeFileSync } from 'node:fs'

let n = 0

/** @param {string} file @param {string | Buffer} data */
export function writeWhole(file, data) {
  const tmp = `${file}.${process.pid}-${n++}.tmp`
  writeFileSync(tmp, data)
  move(tmp, file)
}

/** @param {string} from @param {string} to */
export function move(from, to) {
  for (let i = 0; ; i++) {
    try {
      return renameSync(from, to)
    } catch (e) {
      // Windows refuses while somebody reads the target, a viewer for instance. That passes.
      const code = /** @type {NodeJS.ErrnoException} */ (e).code ?? ''
      if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}
