import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { findAuditEntries } from '../../../modules/audit/audit/server/index.ts'
import { readFileHashes } from '../../files/server/index.ts'
import { mediaStorageKeys } from '../../../modules/media/media/server/index.ts'
import { BACKUP_ID, BackupManifest } from '../shared/backups.ts'
import { countTables, type BackupTarget } from './backup.ts'
import { decryptStream } from './crypto.ts'
import { backupTime } from './keep.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Reading backups back (decision 0007 points 9.6 and 9.7): listing what a target holds, opening a manifest, checking a
 * backup's parts against their hashes and frames, restoring them through the sinks the caller gives (the API's `pg_restore`
 * and `tar`), and comparing what came back with what the manifest says was taken. The rehearsal (`rehearsal.ts`) and the
 * console's restore command (`apps/api/src/console/restore.ts`) are both this, with different sinks.
 */

export interface RestoreSource {
  target: BackupTarget
  /** `SHADE_BACKUP_KEY`. */
  key: Uint8Array
}

export interface ListedBackup {
  id: string
  at: Date
  /** Its manifest, when it could be opened; the reason when not (another key, a changed file). */
  manifest: BackupManifest | null
  problem: string | null
}

/** One piece as a stream. */
async function* single(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}

async function readAll(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const part of source) parts.push(Buffer.from(part))
  return Buffer.concat(parts)
}

/** A backup's manifest, opened with the key and checked against its schema; its id must be the folder's. */
export async function readManifest(source: RestoreSource, id: string, signal?: AbortSignal): Promise<BackupManifest> {
  if (!BACKUP_ID.test(id)) throw new Error(`"${id}" is not the name of a backup (backup-<time>)`)
  const stored = await source.target.get(`${id}/manifest.json.enc`)
  if (!stored) throw new Error(`Backup ${id} has no manifest: it is unfinished, or not there`)
  signal?.throwIfAborted()
  let text: Buffer
  try {
    text = await readAll(decryptStream(single(stored), source.key))
  } catch (cause) {
    throw new Error(`The manifest of ${id} cannot be opened: ${(cause as Error).message}`, { cause })
  }
  const parsed = BackupManifest.safeParse(JSON.parse(text.toString('utf8')))
  if (!parsed.success) throw new Error(`The manifest of ${id} is not one this SHADE reads (${parsed.error.issues[0]?.message ?? 'invalid'})`)
  if (parsed.data.id !== id) throw new Error(`The manifest in ${id} says it is ${parsed.data.id}`)
  return parsed.data
}

/** The finished backups in the target (those with a manifest), newest first, with their manifests where they open. */
export async function listBackups(source: RestoreSource, signal?: AbortSignal): Promise<ListedBackup[]> {
  const ids = new Set<string>()
  for (const object of await source.target.list('backup-', signal ? { signal } : {})) {
    const [id, name] = object.key.split('/')
    if (id && name === 'manifest.json.enc' && backupTime(id)) ids.add(id)
  }
  const listed: ListedBackup[] = []
  for (const id of ids) {
    try {
      listed.push({ id, at: backupTime(id)!, manifest: await readManifest(source, id, signal), problem: null })
    } catch (error) {
      listed.push({ id, at: backupTime(id)!, manifest: null, problem: (error as Error).message })
    }
  }
  return listed.sort((a, b) => b.at.getTime() - a.at.getTime())
}

/** Reads a part from the target as stored, counting its bytes and hashing them on the way. */
async function* storedPart(source: RestoreSource, id: string, part: BackupManifest['parts'][number], seen: { bytes: number, sha256: string }, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  const stream = await source.target.getStream(`${id}/${part.object}`, signal ? { signal } : {})
  if (!stream) throw new Error(`Backup ${id} is missing its part ${part.object}`)
  const hash = createHash('sha256')
  for await (const chunk of stream) {
    signal?.throwIfAborted()
    hash.update(chunk)
    seen.bytes += chunk.length
    yield chunk
  }
  seen.sha256 = hash.digest('hex')
}

/** Throws unless the part read has the size and hash the manifest gives. */
function assertPartMatches(id: string, part: BackupManifest['parts'][number], seen: { bytes: number, sha256: string }): void {
  if (seen.bytes !== part.bytes || seen.sha256 !== part.sha256) {
    throw new Error(`Part ${part.object} of ${id} does not match its manifest: it was changed or damaged (${seen.bytes} of ${part.bytes} bytes, hash ${seen.sha256 === part.sha256 ? 'the same' : 'different'})`)
  }
}

/**
 * Reads every part of a backup through: its size and SHA-256 against the manifest, and every encrypted frame against its
 * tag, so nothing is restored from something altered. Nothing is kept or written. Returns the manifest.
 */
export async function checkBackup(source: RestoreSource, id: string, signal?: AbortSignal): Promise<BackupManifest> {
  const manifest = await readManifest(source, id, signal)
  for (const part of manifest.parts) {
    const seen = { bytes: 0, sha256: '' }
    try {
      for await (const _plain of decryptStream(storedPart(source, id, part, seen, signal), source.key)) signal?.throwIfAborted()
    } catch (cause) {
      if (signal?.aborted) throw cause
      // A frame that does not open (a changed byte, a cut part) is the same finding as a hash that differs.
      if (cause instanceof Error && /backup part/.test(cause.message)) throw new Error(`Part ${part.object} of ${id} does not match its manifest: ${cause.message}`, { cause })
      throw cause
    }
    assertPartMatches(id, part, seen)
  }
  return manifest
}

/** Where a restore puts the parts: each takes the decrypted stream and resolves when it has all of it. */
export interface RestoreSinks {
  database: (stream: AsyncIterable<Uint8Array>) => Promise<void>
  /** The media tar. Left out: the part is skipped (S3 media, or a rehearsal, which only looks at the database). */
  media?: (stream: AsyncIterable<Uint8Array>) => Promise<void>
  /** The media keys an S3 instance's backup recorded (one a line; see `readMediaKeys`). Left out: the part is skipped (it is still checked by `checkBackup`). */
  mediaKeys?: (stream: AsyncIterable<Uint8Array>) => Promise<void>
}

/**
 * Restores a backup: first `checkBackup` (nothing is touched if it fails), then each part is read again, decrypted and
 * given to its sink, and its hash checked once more at the end, so a part that changed between the two reads is found.
 * Returns the manifest.
 */
export async function restoreBackup(source: RestoreSource, id: string, sinks: RestoreSinks, signal?: AbortSignal, options: { checked?: boolean } = {}): Promise<BackupManifest> {
  // `checked`: the caller read the backup through already (the console does, before it empties a database).
  const manifest = options.checked ? await readManifest(source, id, signal) : await checkBackup(source, id, signal)
  for (const part of manifest.parts) {
    const sink = sinks[part.name]
    if (!sink) continue
    const seen = { bytes: 0, sha256: '' }
    await sink(decryptStream(storedPart(source, id, part, seen, signal), source.key))
    assertPartMatches(id, part, seen)
  }
  return manifest
}

/** The keys of the `mediaKeys` part, decrypted: one a line. */
export async function readMediaKeys(stream: AsyncIterable<Uint8Array>): Promise<Set<string>> {
  const keys = new Set<string>()
  let rest = ''
  for await (const chunk of stream) {
    const lines = (rest + Buffer.from(chunk).toString('utf8')).split('\n')
    rest = lines.pop()!
    for (const line of lines) if (line) keys.add(line)
  }
  if (rest) keys.add(rest)
  return keys
}

/**
 * The recorded media keys that are not in the bucket now, sorted. Read-only on purpose: SHADE never deletes or writes in the
 * client's media bucket, it only says what a restored database points at that the bucket no longer holds.
 */
export function missingMediaKeys(recorded: Iterable<string>, present: Iterable<string>): string[] {
  const have = new Set(present)
  return [...new Set(recorded)].filter(key => !have.has(key)).sort()
}

/** The user schemas of a database (everything but Postgres' own). */
async function schemasOf(db: DbOrTx): Promise<string[]> {
  const rows = await db.execute<{ schema_name: string }>(sql`select schema_name from information_schema.schemata where schema_name not in ('pg_catalog', 'information_schema') and schema_name not like 'pg\_%' order by schema_name`)
  return rows.map(row => row.schema_name)
}

/** Whether a database holds no table, view or sequence of its own: what a restore, and a rehearsal's scratch database, must find. */
export async function isDatabaseEmpty(ctx: DataContext): Promise<boolean> {
  const [row] = await db(ctx).execute<{ count: string }>(sql`
    select count(*)::text as count from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\_%' and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')`)
  return Number(row!.count) === 0
}

/** Empties a database: every schema of its own dropped, then an empty `public` again. Only for a scratch database or a replace the operator confirmed. */
export async function emptyDatabase(ctx: DataContext): Promise<void> {
  for (const schema of await schemasOf(db(ctx))) await db(ctx).execute(sql`drop schema if exists ${sql.identifier(schema)} cascade`)
  await db(ctx).execute(sql`create schema public`)
}

export interface RestoredChecks {
  /** The migrations applied in the restored database, as `BackupManifest['migrations']`. */
  migrations: (db: DbOrTx) => Promise<BackupManifest['migrations']>
}

/**
 * What a restored database must match (decision 0007 point 9.7): the manifest's migrations, every table's rows (and no
 * table the manifest does not list), and each sampled private file with the hash it had. Returns the problems; none
 * means it matches. Also the number of tables compared.
 */
export async function verifyRestored(ctx: DataContext, manifest: BackupManifest, checks: RestoredChecks): Promise<{ problems: string[], tables: number }> {
  const problems: string[] = []
  const migrations = await checks.migrations(db(ctx))
  if (JSON.stringify(migrations.core) !== JSON.stringify(manifest.migrations.core)) problems.push(`The migrations differ: the backup held ${manifest.migrations.core.length} of core's, the restored database ${migrations.core.length}`)
  for (const plugin of new Set([...Object.keys(manifest.migrations.modules), ...Object.keys(migrations.modules)])) {
    if (JSON.stringify(manifest.migrations.modules[plugin] ?? []) !== JSON.stringify(migrations.modules[plugin] ?? [])) problems.push(`The migrations of ${plugin} differ`)
  }
  const counted = await countTables(db(ctx))
  for (const table of new Set([...Object.keys(manifest.tables), ...Object.keys(counted)])) {
    const want = manifest.tables[table]
    const got = counted[table]
    if (want === undefined) problems.push(`The table ${table} is in the restored database and not in the manifest`)
    else if (got === undefined) problems.push(`The table ${table} is missing from the restored database`)
    else if (want !== got) problems.push(`The table ${table} has ${got} rows, the backup ${want}`)
  }
  // S3 media: the keys the restored tables point at are as many as the backup recorded (the part itself was read by the check).
  if (manifest.media.keys !== undefined) {
    let keys = 0
    for await (const _key of mediaStorageKeys(ctx)) keys++
    if (keys !== manifest.media.keys) problems.push(`The media tables point at ${keys} keys, the backup recorded ${manifest.media.keys}`)
  }
  const read = new Map((await readFileHashes(ctx, manifest.files)).map(file => [`${file.plugin}\0${file.key}`, file]))
  for (const file of manifest.files) {
    const back = read.get(`${file.plugin}\0${file.key}`)
    if (!back) problems.push(`The private file ${file.plugin}/${file.key} did not come back`)
    else if (back.sha256 !== file.sha256 || back.size !== file.size) problems.push(`The private file ${file.plugin}/${file.key} came back changed`)
  }
  return { problems, tables: Object.keys(manifest.tables).length }
}

/** The erasures of personal data (`privacy.erase`) recorded in `db` after `since`: they are not in a backup taken before, so an admin does them again. */
export async function erasuresSince(ctx: DataContext, since: Date): Promise<{ at: Date, summary: string, by: string | null }[]> {
  const rows = await findAuditEntries(ctx, { filter: { action: 'privacy.erase' }, after: since })
  return rows.map(row => ({ at: row.createdAt, summary: row.summary, by: row.actorName }))
}
