import { createHash } from 'node:crypto'
import { inArray } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { validation } from '../../../../kernel/errors.ts'
import type { ModulePackageFile, ResolvedModulePackage } from '../shared/packages.ts'
import { modulePackageFiles } from './packages.sql.ts'

/*
 * Content-addressable file storage for server packages (format 3): every file's bytes are stored once in
 * `module_package_files`, keyed by their SHA-256. The manifest in `module_packages` names the hashes; this module stores,
 * fetches and verifies the bytes. Identical files across packages and versions share one row, and an update writes
 * only what changed.
 */

/** The SHA-256 of `content`, as 64 lowercase hex characters: the key `module_package_files` and the manifest use. */
export function hashContent(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

/**
 * Stores each file's bytes in `module_package_files`, keyed by hash; a hash already there is left as it is (same bytes, same
 * hash). Inside the caller's transaction. Returns the hashes written (the ones that were not there yet).
 */
export async function storeFiles(tx: DbOrTx, files: ReadonlyMap<string, Buffer>): Promise<string[]> {
  const written: string[] = []
  for (const [hash, content] of files) {
    const inserted = await tx.insert(modulePackageFiles).values({ hash, content, size: content.length })
      .onConflictDoNothing().returning({ hash: modulePackageFiles.hash })
    if (inserted.length) written.push(hash)
  }
  return written
}

/** The hashes of `hashes` that are not in `module_package_files` yet: what an upload still has to send. */
export async function missingHashes(db: DbOrTx, hashes: readonly string[]): Promise<string[]> {
  if (!hashes.length) return []
  const rows = await db.select({ hash: modulePackageFiles.hash }).from(modulePackageFiles).where(inArray(modulePackageFiles.hash, [...hashes]))
  const present = new Set(rows.map(row => row.hash))
  return hashes.filter(hash => !present.has(hash))
}

/** The bytes of every hash in `hashes`, by hash; a hash not in `module_package_files` is absent from the map. */
export async function fetchFiles(db: DbOrTx, hashes: readonly string[]): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>()
  if (!hashes.length) return result
  const rows = await db.select({ hash: modulePackageFiles.hash, content: modulePackageFiles.content }).from(modulePackageFiles).where(inArray(modulePackageFiles.hash, [...hashes]))
  for (const row of rows) result.set(row.hash, row.content)
  return result
}

/**
 * Resolves a manifest to its files: fetches every file's bytes from `module_package_files` and verifies each against the
 * hash the manifest names. VALIDATION when a hash is missing or the bytes do not match: the manifest was stored
 * without its files, or the bytes were changed after storing.
 */
export async function resolvePackage(db: DbOrTx, pkg: ModulePackageFile): Promise<ResolvedModulePackage> {
  const hashes = pkg.files.map(file => file.hash)
  const contents = await fetchFiles(db, hashes)
  const files: Record<string, Buffer> = {}
  for (const ref of pkg.files) {
    const content = contents.get(ref.hash)
    if (!content) {
      throw validation({ key: 'packages.errors.fileMissing', params: { path: ref.path } }, `The file ${ref.path} is missing from storage`)
    }
    if (hashContent(content) !== ref.hash) {
      throw validation({ key: 'packages.errors.fileChanged', params: { path: ref.path } }, `The file ${ref.path} does not match its signed hash`)
    }
    if (content.length !== ref.size) {
      throw validation({ key: 'packages.errors.fileSize', params: { path: ref.path } }, `The file ${ref.path} has a different size than its signed manifest says`)
    }
    files[ref.path] = content
  }
  return { pkg, files }
}

/**
 * The manifest's files as a map of path → bytes, for building: the SDK computes each file's hash and size here, and
 * the server stores the bytes under those hashes. Binary files (not UTF-8 text) are flagged in the manifest.
 */
export function fileEntries(files: ReadonlyMap<string, Buffer>): { path: string, hash: string, size: number, binary?: boolean }[] {
  return [...files.entries()].map(([path, content]) => ({
    path,
    hash: hashContent(content),
    size: content.length,
    ...(isBinary(content) ? { binary: true as const } : {})
  })).sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * Converts path-keyed file contents to hash-keyed, as `storeFiles` and `module_package_files` use. Each file ref in the
 * manifest names its path and hash; the bytes are looked up by path and stored under the hash.
 */
export function contentsByHash(pkg: ModulePackageFile, files: Record<string, Buffer> | ReadonlyMap<string, Buffer>): Map<string, Buffer> {
  const get = (path: string): Buffer | undefined =>
    files instanceof Map
      ? (files as ReadonlyMap<string, Buffer>).get(path)
      : (files as Record<string, Buffer>)[path]
  const result = new Map<string, Buffer>()
  for (const ref of pkg.files) {
    const content = get(ref.path)
    if (content) result.set(ref.hash, content)
  }
  return result
}

/** Whether the bytes are not valid UTF-8 text: an image, font or other binary asset. */
function isBinary(content: Buffer): boolean {
  // A UTF-8 text file never contains a NUL byte or an invalid UTF-8 sequence; checking the first 8 KB is enough.
  const sample = content.subarray(0, 8192)
  if (sample.includes(0)) return true
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample)
    return false
  } catch {
    return true
  }
}
