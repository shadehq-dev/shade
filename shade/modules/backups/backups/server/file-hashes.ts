import { createRegistry } from '../../../../kernel/registry.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The hashes of the modules' private files a backup's manifest carries (decision 0007 points 9.2 and 9.7): the backup
 * writes a sample of them, and a restore rehearsal reads the same files back and compares. Hashed by Postgres, so no
 * file's bytes travel. The files part registers its hashes here (RS9e's inversion of backups -> files: files registers
 * its hashes), so the always-on backups module imports no switched module.
 */

/** One private file's hash, as the backup's manifest carries it. */
export interface FileHash {
  plugin: string
  key: string
  size: number
  sha256: string
}

/** What a part that keeps private files answers about them. */
export interface FileHashes {
  /** Up to `limit` files, the same ones every time the files are the same. */
  sample: (ctx: DataContext, limit: number) => Promise<FileHash[]>
  /** The hashes of these files as the database holds them now; a file that is not there is left out. */
  read: (ctx: DataContext, refs: readonly { plugin: string, key: string }[]) => Promise<FileHash[]>
}

const HASHES = createRegistry<FileHashes>('file hashes', 'refuse')

/** Registers what `name` answers about the private files it keeps (the files part, at load). */
export function registerFileHashes(name: string, hashes: FileHashes): void {
  HASHES.register(name, hashes)
}

/** The sample of the private files' hashes for a backup's manifest; empty while no part registered (no files, no hashes). */
export async function sampleFileHashes(ctx: DataContext, limit: number): Promise<FileHash[]> {
  const all: FileHash[] = []
  for (const hashes of HASHES.values()) all.push(...await hashes.sample(ctx, limit))
  return all
}

/** The hashes of `refs` as the database holds them now, from every part that keeps files. */
export async function readFileHashes(ctx: DataContext, refs: readonly { plugin: string, key: string }[]): Promise<FileHash[]> {
  const all: FileHash[] = []
  for (const hashes of HASHES.values()) all.push(...await hashes.read(ctx, refs))
  return all
}
