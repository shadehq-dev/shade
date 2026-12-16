import { and, eq, or, sql } from 'drizzle-orm'
import { registerFileHashes } from '../../../modules/backups/backups/server/index.ts'
import { moduleFileData } from './files.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * A sample of the private files with the SHA-256 of what is stored (decision 0007 points 9.2 and 9.7): the backup writes it
 * into its manifest, and a restore rehearsal reads the same files back from the restored database and compares. Hashed
 * by Postgres, so no file's bytes travel.
 */

interface FileHash {
  plugin: string
  key: string
  size: number
  sha256: string
}

const columns = {
  plugin: moduleFileData.module,
  key: moduleFileData.key,
  size: moduleFileData.size,
  sha256: sql<string>`encode(sha256(${moduleFileData.body}), 'hex')`
}

/** Up to `limit` files, the same ones every time the files are the same (ordered by a hash of their names, not by age). No permission check: the backup engine's own read. */
export async function sampleFileHashes(ctx: DataContext, limit: number): Promise<FileHash[]> {
  return db(ctx).select(columns).from(moduleFileData).orderBy(sql`md5(${moduleFileData.module} || ':' || ${moduleFileData.key})`).limit(limit)
}

/** The hashes of these files as the database holds them now; a file that is not there is left out. */
export async function readFileHashes(ctx: DataContext, refs: readonly { plugin: string, key: string }[]): Promise<FileHash[]> {
  if (!refs.length) return []
  return db(ctx).select(columns).from(moduleFileData).where(or(...refs.map(ref => and(eq(moduleFileData.module, ref.plugin), eq(moduleFileData.key, ref.key)))))
}

// Files registers its hashes with backups (RS9f): the backup's manifest carries a sample of them, and the restore
// rehearsal reads them back and compares, so the always-on backups module imports no switched module.
registerFileHashes('files', { sample: sampleFileHashes, read: readFileHashes })
