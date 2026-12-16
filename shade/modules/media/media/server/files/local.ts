import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { validation } from '../../../../../kernel/errors.ts'
import type { FilesDriver } from './types.ts'

export interface LocalFilesOptions {
  /** Absolute directory where files are written, e.g. `/data/uploads`. Created if missing. */
  root: string
  /** Public URL that maps to `root`, without trailing slash, e.g. `https://admin.example.com/uploads`. */
  publicBaseUrl: string
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'

/**
 * Stores files on the local filesystem (default; a Docker volume in production).
 *
 * - **Path traversal guard**: every method resolves `path.resolve(root, key)` and throws unless the
 *   result starts with `path.resolve(root) + path.sep`. Also reject keys that are absolute, contain `\0`,
 *   backslashes, or `..` segments before resolving. Use `resolveKey` for this.
 * - `put`: `mkdir -p` the parent directory, write to a temp file in the same directory, then `rename`
 *   (atomic; no half-written files served).
 * - `get`: read the file; `ENOENT` → `null`.
 * - `delete`: `rm` with `force: true`; afterwards remove empty parent directories up to `root` (optional).
 * - `exists`: `stat`, false on `ENOENT`.
 * - `url`: `${publicBaseUrl}/${key}` with each segment `encodeURIComponent`-ed.
 */
export function createLocalFiles(options: LocalFilesOptions): FilesDriver {
  const root = path.resolve(options.root)
  const base = options.publicBaseUrl.replace(/\/+$/, '')

  return {
    async put(key, body) {
      const file = resolveKey(root, key)
      await mkdir(path.dirname(file), { recursive: true })
      const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
      try {
        await writeFile(temp, body)
        await rename(temp, file)
      } catch (error) {
        await rm(temp, { force: true })
        throw error
      }
    },

    async get(key) {
      try {
        return new Uint8Array(await readFile(resolveKey(root, key)))
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },

    async delete(key) {
      const file = resolveKey(root, key)
      await rm(file, { force: true })
      // Tidy empty `media/<yyyy>/<mm>` folders; stops at the first non-empty one (rmdir refuses those).
      for (let dir = path.dirname(file); dir.startsWith(root + path.sep); dir = path.dirname(dir)) {
        try {
          await rmdir(dir)
        } catch {
          break
        }
      }
    },

    async exists(key) {
      try {
        return (await stat(resolveKey(root, key))).isFile()
      } catch (error) {
        if (isMissing(error)) return false
        throw error
      }
    },

    url(key) {
      resolveKey(root, key)
      return `${base}/${key.split('/').map(encodeURIComponent).join('/')}`
    }
  }
}

/**
 * Maps a storage key to an absolute path inside `root`, or throws VALIDATION for unsafe keys.
 * Exported for tests: cover `../x`, `a/../../x`, `/etc/passwd`, `a\\..\\x`, `%2e%2e/x` (keys are not URL-decoded here).
 */
export function resolveKey(root: string, key: string): string {
  const unsafe = !key
    || key.includes('\0')
    || key.includes('\\')
    || key.startsWith('/')
    || /^[a-z]:/i.test(key)
    || key.split('/').some(segment => segment === '' || segment === '.' || segment === '..')
  if (unsafe) throw validation({ key: 'media.errors.invalidStorageKey' }, 'Invalid storage key')
  const base = path.resolve(root)
  const resolved = path.resolve(base, key)
  if (!resolved.startsWith(base + path.sep)) throw validation({ key: 'media.errors.invalidStorageKey' }, 'Invalid storage key')
  return resolved
}
