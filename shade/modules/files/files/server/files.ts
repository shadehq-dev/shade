import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { bumpCounter, readCounter, USAGE_OWNER } from '../../../../kernel/counters/index.ts'
import { advisoryLock, type DbOrTx } from '../../../../kernel/db/index.ts'
import { keyPage, startsWithPattern } from '../../../../kernel/service-helpers.ts'
import { and, asc, eq, getTableName, like, lt, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { conflict, forbidden, validation } from '../../../../kernel/errors.ts'
import { requireModuleCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { moduleFileData } from './files.sql.ts'
import { assertRoom } from '../../../operations/limits/server/index.ts'
// What private files count toward the storage limit (decision 0004 point 15).
import './limit-counts.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Private files (decision 0013 point 17): every trusted module's own files, kept in Postgres (`module_files`) behind
 * the `files` capability, never served by SHADE. A provider: a module calls `moduleFiles(ctx)`.
 *
 * - The module is the one core made the context for (`moduleOfContext`): a module can't name another's files.
 * - Every call checks the capability first (`requireCapability`); the declared `maxBytes` is the module's total.
 * - A file is at most `PLUGIN_FILE_MAX_BYTES`; the total is checked in the write's transaction, under a lock per
 *   module, so concurrent writes can't pass it.
 * - Pass the transaction of the change a file belongs to (`withDb(ctx, tx)`): an invoice is
 *   kept exactly when its order is paid.
 * - A module serves its files to whoever may read them through its own routes (a `Response` with the bytes), after
 *   its own permission check.
 */

/** One file as `get` gives it. */
export interface ModuleFile {
  key: string
  contentType: string
  size: number
  body: Uint8Array
  /** When it was first written (ISO); retention counts from here. */
  createdAt: string
}

/** One file as `list` gives it, without its bytes. */
export type ModuleFileInfo = Omit<ModuleFile, 'body'>

/** One module's private files, as `moduleFiles(ctx)` gives them (the SDK's `ModuleFiles`). */
export interface ModuleFiles {
  /** Writes a file under `key`, replacing one with that key (its `createdAt` stays). */
  put(key: string, body: Uint8Array, options: { contentType: string }): Promise<void>
  /** The file, or null when there is none. */
  get(key: string): Promise<ModuleFile | null>
  delete(key: string): Promise<void>
  /** Files whose key starts with `prefix`, in key order, at most `limit` (default 100, at most 1000), after `cursor`. */
  list(options?: { prefix?: string, limit?: number, cursor?: string }): Promise<{ files: ModuleFileInfo[], cursor: string | null }>
}

/** The largest one file may be: 25 MB. */
export const PLUGIN_FILE_MAX_BYTES = 25 * 1024 * 1024
/** The longest key a module may give. */
export const PLUGIN_FILE_MAX_KEY_LENGTH = 200

/** A key: 1 to 200 letters, digits and `._-/`, no empty, `.` or `..` segment (`invoices/2026-0001.pdf`). */
const KEY = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/
/** A content type: `type/subtype`, as `application/pdf`. */
const CONTENT_TYPE = /^[a-z]+\/[a-z0-9.+-]+$/

function checkedKey(key: unknown): string {
  if (typeof key !== 'string' || key.length > PLUGIN_FILE_MAX_KEY_LENGTH || !KEY.test(key) || key.split('/').some(part => part === '.' || part === '..')) {
    throw validation(`A file's key is 1 to ${PLUGIN_FILE_MAX_KEY_LENGTH} letters, digits and ._-/, such as invoices/2026-0001.pdf`)
  }
  return key
}

const t = moduleFileData
const info = { key: t.key, contentType: t.contentType, size: t.size, createdAt: t.createdAt }
const isoOf = <R extends { createdAt: Date }>(row: R) => ({ ...row, createdAt: row.createdAt.toISOString() })

/** The module whose context this is, with the `files` capability: its total quota. */
async function checked(ctx: ServiceContext): Promise<{ plugin: string, maxBytes: number }> {
  const { plugin, params } = await requireModuleCapability(ctx, 'files', () => forbidden({ key: 'files.errors.modulesOwn' }, 'Private files are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  return { plugin, maxBytes: typeof params?.maxBytes === 'number' ? params.maxBytes : PLUGIN_FILE_MAX_BYTES }
}

/** One module's private files (decision 0013 point 17), in the context's database or transaction. */
export function moduleFiles(ctx: ServiceContext): ModuleFiles {
  return {
    async put(key, body, options) {
      const name = checkedKey(key)
      if (!(body instanceof Uint8Array)) throw validation({ key: 'files.errors.notBytes' }, 'A file is bytes (a Uint8Array)')
      if (typeof options?.contentType !== 'string' || !CONTENT_TYPE.test(options.contentType)) throw validation({ key: 'files.errors.contentType' }, 'A file needs its content type, such as application/pdf')
      if (body.byteLength > PLUGIN_FILE_MAX_BYTES) throw validation({ key: 'files.errors.tooLarge' }, 'A file is at most 25 MB')
      const { plugin, maxBytes } = await checked(ctx)
      // A savepoint inside the change's own transaction when it gave one.
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        // One writer per module at a time: two can't both take the last bytes.
        await advisoryLock(tx, `files:${plugin}`)
        // The files' bytes counter (RS5h): the quota reads the module's counter, never a scan of every file.
        const held = await readCounter(tx, plugin, 'files-bytes')
        const [before] = await tx.select({ size: t.size }).from(t).where(and(eq(t.module, plugin), eq(t.key, name)))
        const growth = body.byteLength - (before?.size ?? 0)
        // The instance's storage limit (decision 0004 point 15), for what this write adds over the file it replaces.
        if (growth > 0) await assertRoom(withDb(ctx, tx), 'storage', growth)
        if (held + growth > maxBytes) throw conflict(`The plugin's private files are full (${maxBytes} bytes)`)
        await tx.insert(t).values({ module: plugin, key: name, contentType: options.contentType, size: body.byteLength, body })
          .onConflictDoUpdate({ target: [t.module, t.key], set: { contentType: options.contentType, size: body.byteLength, body, updatedAt: sql`now()` } })
        // The counters (RS5h): the module's bytes and the storage limit's, in the same transaction.
        await bumpCounter(tx, plugin, 'files-bytes', growth)
        await bumpCounter(tx, USAGE_OWNER, 'storage', growth)
      })
    },

    async get(key) {
      const name = checkedKey(key)
      const { plugin } = await checked(ctx)
      const [row] = await db(ctx).select({ ...info, body: t.body }).from(t).where(and(eq(t.module, plugin), eq(t.key, name)))
      return row ? isoOf(row) : null
    },

    async delete(key) {
      const name = checkedKey(key)
      const { plugin } = await checked(ctx)
      const [gone] = await db(ctx).delete(t).where(and(eq(t.module, plugin), eq(t.key, name))).returning({ size: t.size })
      // The counters (RS5h): the file's bytes go back to the module's quota and the storage limit's.
      if (gone) {
        await bumpCounter(db(ctx), plugin, 'files-bytes', -gone.size)
        await bumpCounter(db(ctx), USAGE_OWNER, 'storage', -gone.size)
      }
    },

    async list(options = {}) {
      const { prefix, limit, cursor } = keyPage(options, PLUGIN_FILE_MAX_KEY_LENGTH)
      const { plugin } = await checked(ctx)
      // In byte order, as kv's: a cursor means the same in both.
      const rows = await db(ctx).select(info).from(t)
        .where(and(eq(t.module, plugin), like(t.key, startsWithPattern(prefix)), cursor ? sql`${t.key} collate "C" > ${cursor}` : undefined))
        .orderBy(asc(sql`${t.key} collate "C"`)).limit(limit + 1)
      const files = rows.slice(0, limit).map(isoOf)
      return { files, cursor: rows.length > limit ? files.at(-1)!.key : null }
    }
  }
}

/** A module's files as stored, for its backup before uninstalling: each body as base64. */
export async function fileRowsOf(ctx: DataContext, plugin: string): Promise<Record<string, unknown>[]> {
  const rows = await db(ctx).select().from(t).where(eq(t.module, plugin)).orderBy(asc(t.key))
  return rows.map(row => ({ ...row, body: Buffer.from(row.body).toString('base64') }))
}

/** The bytes of the deleted files go back to the counters (RS5h), in the same transaction. */
async function bumpRemovedFiles(tx: DbOrTx, plugin: string, gone: { size: number }[]): Promise<void> {
  if (!gone.length) return
  const bytes = gone.reduce((total, row) => total + row.size, 0)
  await bumpCounter(tx, plugin, 'files-bytes', -bytes)
  await bumpCounter(tx, USAGE_OWNER, 'storage', -bytes)
}

/** Deletes every file of a module (uninstalling it, after its backup); returns how many. */
export async function forgetFiles(ctx: DataContext, plugin: string): Promise<number> {
  const gone = await db(ctx).delete(t).where(eq(t.module, plugin)).returning({ size: t.size })
  await bumpRemovedFiles(db(ctx), plugin, gone)
  return gone.length
}

/** Deletes a module's files written before `before` (its retention kind's period); returns how many. */
export async function purgeFiles(ctx: DataContext, plugin: string, before: Date): Promise<number> {
  const gone = await db(ctx).delete(t).where(and(eq(t.module, plugin), lt(t.createdAt, before))).returning({ size: t.size })
  await bumpRemovedFiles(db(ctx), plugin, gone)
  return gone.length
}

// A module's private files, each body as base64, backed up and forgotten when it is uninstalled (review foundation 1).
registerModuleOwnedData({
  key: 'files',
  backup: own(async (db, plugin) => ({ [getTableName(moduleFileData)]: await fileRowsOf({ db }, plugin) })),
  forget: own(async (tx, plugin) => ({ files: await forgetFiles({ db: tx }, plugin) }))
})
