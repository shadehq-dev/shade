import { and, eq, or, sql } from 'drizzle-orm'
import { pluginFileData } from './files.sql.ts'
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
  plugin: pluginFileData.plugin,
  key: pluginFileData.key,
  size: pluginFileData.size,
  sha256: sql<string>`encode(sha256(${pluginFileData.body}), 'hex')`
}

/** Up to `limit` files, the same ones every time the files are the same (ordered by a hash of their names, not by age). No permission check: the backup engine's own read. */
export async function sampleFileHashes(ctx: DataContext, limit: number): Promise<FileHash[]> {
  return db(ctx).select(columns).from(pluginFileData).orderBy(sql`md5(${pluginFileData.plugin} || ':' || ${pluginFileData.key})`).limit(limit)
}

/** The hashes of these files as the database holds them now; a file that is not there is left out. */
export async function readFileHashes(ctx: DataContext, refs: readonly { plugin: string, key: string }[]): Promise<FileHash[]> {
  if (!refs.length) return []
  return db(ctx).select(columns).from(pluginFileData).where(or(...refs.map(ref => and(eq(pluginFileData.plugin, ref.plugin), eq(pluginFileData.key, ref.key)))))
}
