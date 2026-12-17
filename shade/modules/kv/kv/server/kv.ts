import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { bumpCounter, readCounter, registerCounterKind } from '../../../../kernel/counters/index.ts'
import { advisoryLock } from '../../../../kernel/db/index.ts'
import { and, asc, count, eq, getTableName, gt, inArray, isNull, like, lte, or, sql, type SQL } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { isTracing, span } from '../../../../kernel/trace.ts'
import { conflict, forbidden, notFound, validation } from '../../../../kernel/errors.ts'
import { installedModuleOf, requireCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { keyPage, normalizeUuid, startsWithPattern } from '../../../../kernel/service-helpers.ts'
import { isAccount } from '../../../../features/privacy/server/index.ts'
import { moduleKvData } from './kv.sql.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { inTransaction } from '../../../../kernel/context.ts'

/*
 * kv (decision 0013 point 14; decision 0007 point 4): every module's own key-value storage with atomic counters,
 * stored in Postgres (`module_kv`), behind the `kv` capability. A provider, the same for both kinds of
 * module: a trusted module calls `moduleKv(ctx)`, an untrusted one `shade.kv` in the sandbox, which the bridge answers
 * with this service (`sandboxCall`).
 *
 * - The module is the one core made the context for (`moduleOfContext`), never `ctx.plugin`: a module can't name
 *   another's keys. Every key it reads, writes, lists or counts is its own.
 * - Every call checks the capability first (`requireCapability`): declared, allowed for its trust and, when optional,
 *   switched on. The parameters the admin agreed to give the quotas (`maxKeys`, `maxValueBytes`).
 * - Quotas are checked in the write's transaction, under a lock per module, so concurrent writes can't pass them.
 * - `increment` is one atomic statement: concurrent increments all count.
 * - `forAccount(id)` scopes keys to an account (`account_id`): they are found, exported and erased with the account
 *   (privacy's account data, decision 0017), and deleted when the account is.
 * - A key set with `ttlMs` expires: it reads as missing at once, and the purge (`KV_PURGE_SCHEDULE`) deletes it.
 * Postgres is the record. Redis holds nothing of kv: the design allows it to speed up counters and expiry later,
 * rebuildable from this table (decision 0007 point 4), and nothing needs that yet.
 */

/** A kv value: anything JSON can hold. */
export type KvValue = string | number | boolean | null | KvValue[] | { [key: string]: KvValue }

/** One key as `list` gives it. */
export interface KvListedKey {
  key: string
  /** When it was last written (ISO). */
  updatedAt: string
}

/** One module's kv, as `moduleKv(ctx)` gives it (the SDK's `ModuleKv`). */
export interface ModuleKv {
  /** The value, or a counter's count; null for a key that is not there or has expired. */
  get<T extends KvValue = KvValue>(key: string): Promise<T | null>
  /**
   * Sets a value (JSON, at most `maxValueBytes`); `ttlMs` (1 second to 366 days) makes it expire. `ifUnchanged` sets it
   * only while the key still holds that value, as `get` gave it (`null`: while it is not there), and is CONFLICT
   * (`kv.errors.changed`) otherwise: read again and redo the change. For a list or map changed by read, change, write.
   */
  set(key: string, value: KvValue, options?: { ttlMs?: number, ifUnchanged?: KvValue }): Promise<void>
  delete(key: string): Promise<void>
  /** Keys starting with `prefix`, in key order, at most `limit` (default 100, at most 1000), after `cursor`. */
  list(options?: { prefix?: string, limit?: number, cursor?: string }): Promise<{ keys: KvListedKey[], cursor: string | null }>
  /** Adds `by` (default 1; negative counts down) to a counter atomically and returns the new count. */
  increment(key: string, by?: number): Promise<number>
  /** The same kv scoped to one account: found, exported and erased with it (`personal: 'account'`). */
  forAccount(accountId: string): ModuleKv
}

/** Today's sandbox limits, the `kv` capability's defaults (decision 0013). */
export const KV_DEFAULT_MAX_KEYS = 10_000
export const KV_MAX_MAX_KEYS = 100_000
export const KV_DEFAULT_MAX_VALUE_BYTES = 256 * 1024
export const KV_MAX_MAX_VALUE_BYTES = 1024 * 1024
/** The longest key a module may give. */
export const KV_MAX_KEY_LENGTH = 200
/** A `ttlMs` lies between one second and 366 days. */
const MIN_TTL_MS = 1000
const MAX_TTL_MS = 366 * 24 * 60 * 60 * 1000
/** A count stays a number JavaScript holds exactly. */
const MAX_COUNT = Number.MAX_SAFE_INTEGER

/**
 * What separates an account's keys from the module's own in `module_kv.key`: `\u001f<account id>\u001f<key>`. A module's own
 * keys can't contain control characters, so they never meet an account's; reads also compare `account_id`.
 */
const ACCOUNT_MARK = '\u001F'

/** The quotas of one module's kv, from its declaration. */
interface KvLimits {
  maxKeys: number
  maxValueBytes: number
}

const limitsOf = (params: Record<string, unknown> | null): KvLimits => ({
  maxKeys: typeof params?.maxKeys === 'number' ? params.maxKeys : KV_DEFAULT_MAX_KEYS,
  maxValueBytes: typeof params?.maxValueBytes === 'number' ? params.maxValueBytes : KV_DEFAULT_MAX_VALUE_BYTES
})

// eslint-disable-next-line no-control-regex -- control characters are what it refuses
const CONTROL = /[\u0000-\u001F\u007F]/

/** A module's key: a text of 1 to 200 characters without control characters (VALIDATION otherwise). */
function checkedKey(key: unknown): string {
  if (typeof key !== 'string' || !key || key.length > KV_MAX_KEY_LENGTH || CONTROL.test(key)) {
    throw validation(`A key is a text of 1 to ${KV_MAX_KEY_LENGTH} characters, without control characters`)
  }
  return key
}

/** The value as it is stored: what JSON keeps of it, at most `maxValueBytes` (VALIDATION otherwise). */
function checkedValue(value: unknown, limits: KvLimits): KvValue {
  if (value === undefined) throw validation({ key: 'kv.errors.valueRequired' }, 'A value is required (use kv.delete to remove a key)')
  let json: string | undefined
  try {
    json = JSON.stringify(value)
  } catch {
    json = undefined
  }
  if (json === undefined) throw validation({ key: 'kv.errors.valueJson' }, 'A value is something JSON can hold')
  if (Buffer.byteLength(json) > limits.maxValueBytes) throw validation(`The value is larger than ${formatBytes(limits.maxValueBytes)}`)
  return JSON.parse(json) as KvValue
}

const formatBytes = (bytes: number) => (bytes % 1024 === 0 ? `${bytes / 1024} KB` : `${bytes} bytes`)

function checkedTtl(ttlMs: unknown): number | undefined {
  if (ttlMs === undefined) return undefined
  if (typeof ttlMs !== 'number' || !Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS) throw validation({ key: 'kv.errors.ttl' }, 'ttlMs is a whole number of milliseconds, from 1000 (a second) to 366 days')
  return ttlMs
}

function checkedBy(by: unknown): number {
  if (typeof by !== 'number' || !Number.isSafeInteger(by)) throw validation({ key: 'kv.errors.counterWhole' }, 'A counter grows by a whole number')
  return by
}

/** Where one kv's keys live: the module, and the account they belong to (or null for the module's own). */
interface Scope {
  plugin: string
  accountId: string | null
}

const storedKey = (scope: Scope, key: string) => (scope.accountId ? `${ACCOUNT_MARK}${scope.accountId}${ACCOUNT_MARK}${key}` : key)
const ownKey = (scope: Scope, stored: string) => (scope.accountId ? stored.slice(scope.accountId.length + 2) : stored)

const t = moduleKvData

/** The rows of this scope: the module's, with this account id or none. */
const inScope = (scope: Scope): SQL => and(eq(t.module, scope.plugin), scope.accountId ? eq(t.accountId, scope.accountId) : isNull(t.accountId))!
/** Not expired. */
const live = (): SQL => or(isNull(t.expiresAt), gt(t.expiresAt, sql`now()`))!
/** The row's account id is this scope's. */
const sameAccount = (scope: Scope): SQL => (scope.accountId ? sql`${t.accountId} = ${scope.accountId}` : sql`${t.accountId} is null`)

/** Escapes `%`, `_` and `\` for a LIKE that matches the start of a key. */
/**
 * Makes room for one new key of `scope.plugin` in `tx`, under the module's lock: CONFLICT when its kv holds `maxKeys`
 * keys already (keys of all its accounts count). The count is the module's `kv-keys` counter (RS5h), kept on write —
 * never a `count(*)` here. Expired keys are deleted first when it is full, so they never hold a place.
 */
async function roomForOneMore(tx: DbOrTx, scope: Scope, limits: KvLimits): Promise<void> {
  // One writer of new keys per module at a time: two can't both take the last place.
  await advisoryLock(tx, `kv:${scope.plugin}`)
  if (await readCounter(tx, scope.plugin, 'kv-keys') < limits.maxKeys) return
  const gone = await tx.delete(t).where(and(eq(t.module, scope.plugin), lte(t.expiresAt, sql`now()`))).returning({ key: t.key })
  if (gone.length) await bumpCounter(tx, scope.plugin, 'kv-keys', -gone.length)
  if (await readCounter(tx, scope.plugin, 'kv-keys') >= limits.maxKeys) throw conflict(`The plugin's kv is full (${limits.maxKeys} keys)`)
}

/** Whether a row of this exact stored key exists for another scope (an old key that looks like an account's). */
async function takenElsewhere(db: DbOrTx, scope: Scope, key: string): Promise<boolean> {
  const [row] = await db.select({ accountId: t.accountId }).from(t).where(and(eq(t.module, scope.plugin), eq(t.key, key)))
  return !!row && (row.accountId ?? null) !== scope.accountId
}

/** The kv of one scope, after the capability check that gave `limits`. */
function scopedKv(ctx: ServiceContext, scope: Scope, check: () => Promise<KvLimits>): ModuleKv {
  return {
    async get<T extends KvValue = KvValue>(key: string): Promise<T | null> {
      const name = storedKey(scope, checkedKey(key))
      await check()
      const [row] = await db(ctx).select({ value: t.value, counter: t.counter }).from(t).where(and(inScope(scope), eq(t.key, name), live()))
      if (!row) return null
      return (row.counter ?? row.value ?? null) as T | null
    },

    async set(key, value, options = {}) {
      const name = storedKey(scope, checkedKey(key))
      const ttlMs = checkedTtl(options.ttlMs)
      const limits = await check()
      const stored = checkedValue(value, limits)
      // What the key must still hold, as JSON; undefined when the set is not conditional.
      const expected = 'ifUnchanged' in options && options.ifUnchanged !== undefined ? JSON.stringify(checkedValue(options.ifUnchanged, { ...limits, maxValueBytes: Number.MAX_SAFE_INTEGER })) : undefined
      const changed = () => conflict({ key: 'kv.errors.changed', params: { key } }, `The value of "${key}" changed since it was read: read it again and redo the change`)
      const expiresAt = ttlMs === undefined ? null : sql`now() + ${`${ttlMs} milliseconds`}::interval`
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        // A key it has already: no place taken, no lock. Conditional: only while it holds what was read (as `get` reads
        // it: an expired key is missing, a counter its count); a write that commits first makes this one match nothing.
        const unchanged = expected === undefined
          ? []
          : [sql`(case when ${t.expiresAt} is not null and ${t.expiresAt} <= now() then 'null'::jsonb else coalesce(to_jsonb(${t.counter}), ${t.value}, 'null'::jsonb) end) = ${expected}::jsonb`]
        const updated = await tx.update(t).set({ value: stored, counter: null, expiresAt, updatedAt: sql`now()` })
          .where(and(inScope(scope), eq(t.key, name), ...unchanged)).returning({ key: t.key })
        if (updated.length) return
        // Not set: either the key isn't there, or it holds something else than what was read.
        if (expected !== undefined && (expected !== 'null' || (await tx.select({ key: t.key }).from(t).where(and(inScope(scope), eq(t.key, name)))).length)) throw changed()
        await roomForOneMore(tx, scope, limits)
        const inserted = await tx.insert(t).values({ module: scope.plugin, key: name, accountId: scope.accountId, value: stored, counter: null, expiresAt, updatedAt: sql`now()` })
          .onConflictDoNothing().returning({ key: t.key })
        if (!inserted.length) throw expected === undefined ? conflict(`The key "${key}" is taken`) : changed()
        // The kv-keys counter (RS5h): one more key of this module, in the same transaction.
        await bumpCounter(tx, scope.plugin, 'kv-keys', 1)
      })
    },

    async delete(key) {
      const name = storedKey(scope, checkedKey(key))
      await check()
      const gone = await db(ctx).delete(t).where(and(inScope(scope), eq(t.key, name))).returning({ key: t.key })
      // The kv-keys counter (RS5h): one key of this module fewer.
      if (gone.length) await bumpCounter(db(ctx), scope.plugin, 'kv-keys', -gone.length)
    },

    async list(options = {}) {
      const { prefix, limit, cursor } = keyPage(options, KV_MAX_KEY_LENGTH)
      await check()
      const after = cursor ? [sql`${t.key} collate "C" > ${storedKey(scope, cursor)}`] : []
      const rows = await db(ctx).select({ key: t.key, updatedAt: t.updatedAt }).from(t)
        .where(and(inScope(scope), like(t.key, startsWithPattern(storedKey(scope, prefix))), live(), ...after))
        .orderBy(asc(sql`${t.key} collate "C"`)).limit(limit + 1)
      const page = rows.slice(0, limit).map(row => ({ key: ownKey(scope, row.key), updatedAt: row.updatedAt.toISOString() }))
      return { keys: page, cursor: rows.length > limit ? page[page.length - 1]!.key : null }
    },

    async increment(key, by = 1) {
      const name = storedKey(scope, checkedKey(key))
      const step = checkedBy(by)
      const limits = await check()
      const expired = sql`(${t.expiresAt} is not null and ${t.expiresAt} <= now())`
      // A counter it has: one statement, the row locked while it adds, so concurrent increments all count.
      const [counted] = await db(ctx).update(t).set({ counter: sql`${t.counter} + ${step}`, updatedAt: sql`now()` })
        .where(and(inScope(scope), eq(t.key, name), sql`${t.counter} is not null`, sql`not ${expired}`, sql`abs(${t.counter} + ${step}) <= ${MAX_COUNT}`))
        .returning({ counter: t.counter })
      if (counted) return counted.counter!
      return inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        await roomForOneMore(tx, scope, limits)
        // Whether the key is there already, under the module's lock: only a new key takes a place (RS5h's counter).
        const [existing] = await tx.select({ key: t.key }).from(t).where(and(inScope(scope), eq(t.key, name)))
        // A new counter, or one that expired; the same upsert counts on when another call made it meanwhile.
        const [row] = await tx.insert(t).values({ module: scope.plugin, key: name, accountId: scope.accountId, value: null, counter: step, expiresAt: null, updatedAt: sql`now()` })
          .onConflictDoUpdate({
            target: [t.module, t.key],
            set: {
              counter: sql`case when ${expired} then ${step}::bigint else ${t.counter} + ${step} end`,
              value: sql`case when ${expired} then null else ${t.value} end`,
              expiresAt: sql`case when ${expired} then null else ${t.expiresAt} end`,
              updatedAt: sql`now()`
            },
            setWhere: sql`${sameAccount(scope)} and (${expired} or (${t.counter} is not null and abs(${t.counter} + ${step}) <= ${MAX_COUNT}))`
          })
          .returning({ counter: t.counter })
        if (row) {
          if (!existing) await bumpCounter(tx, scope.plugin, 'kv-keys', 1)
          return row.counter!
        }
        if (await takenElsewhere(tx, scope, name)) throw conflict(`The key "${key}" is taken`)
        const [held] = await tx.select({ counter: t.counter }).from(t).where(and(inScope(scope), eq(t.key, name)))
        throw conflict(held?.counter === null ? `"${key}" holds a value, not a counter` : `"${key}" would count past ${MAX_COUNT}`)
      })
    },

    forAccount(accountId) {
      if (scope.accountId) throw validation({ key: 'kv.errors.accountAlready' }, 'This kv is an account\'s already')
      const id = typeof accountId === 'string' ? normalizeUuid(accountId) : null
      if (!id) throw validation({ key: 'kv.errors.accountById' }, 'An account is named by their account\'s id')
      return scopedKv(ctx, { plugin: scope.plugin, accountId: id }, async () => {
        const limits = await check()
        // Nothing is kept for an account that does not exist: it would never be found or erased with anyone.
        if (!await isAccount(ctx, id)) throw notFound({ key: 'kv.errors.noAccount' }, 'No account has this id')
        return limits
      })
    }
  }
}

/**
 * The kv of the module core made `ctx` for (`moduleOfContext`; FORBIDDEN for core's own contexts and contexts a
 * module made up). Every call checks the `kv` capability first (FORBIDDEN without it, counted for the module) and keeps
 * to its quotas: `maxKeys` keys (CONFLICT when full) of at most `maxValueBytes` each (VALIDATION).
 */
export function moduleKv(ctx: ServiceContext): ModuleKv {
  const plugin = installedModuleOf(ctx, () => forbidden({ key: 'kv.errors.modulesOwn' }, 'kv is a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  const kv = scopedKv(ctx, { plugin, accountId: null }, async () => limitsOf(await requireCapability(ctx, 'kv')))
  return isTracing() ? tracedKv(kv, plugin) : kv
}

/** The module's kv with each call a span (decision 0018 point 11.3): `ctx.kv <call>` with `plugin`, never the key or the value. */
function tracedKv(kv: ModuleKv, plugin: string): ModuleKv {
  const call = <T>(name: string, work: () => Promise<T>) => span(`ctx.kv ${name}`, { plugin }, work)
  return {
    get: <T extends KvValue = KvValue>(key: string) => call('get', () => kv.get<T>(key)),
    set: (key, value, options) => call('set', () => kv.set(key, value, options)),
    delete: key => call('delete', () => kv.delete(key)),
    list: options => call('list', () => kv.list(options)),
    increment: (key, by) => call('increment', () => kv.increment(key, by)),
    forAccount: accountId => tracedKv(kv.forAccount(accountId), plugin)
  }
}

// ── For core: privacy, uninstalling, the purge ──────────────────────────────────────────────────────────────

/** An account's keys of every module, for a person's export (privacy's account data, decision 0017). */
export async function kvOfAccounts(ctx: DataContext, accountIds: readonly string[]): Promise<{ plugin: string, key: string, value: unknown, updatedAt: string }[]> {
  if (!accountIds.length) return []
  const rows = await db(ctx).select().from(t).where(inArray(t.accountId, [...accountIds])).orderBy(asc(t.module), asc(t.key))
  return rows.map(row => ({ plugin: row.module, key: ownKey({ plugin: row.module, accountId: row.accountId }, row.key), value: row.counter ?? row.value, updatedAt: row.updatedAt.toISOString() }))
}

/** The kv-keys counters of the modules whose keys went: one fewer per key deleted (RS5h), in the same transaction. */
async function bumpRemovedKeys(tx: DbOrTx, gone: { module: string }[]): Promise<void> {
  const perModule = new Map<string, number>()
  for (const row of gone) perModule.set(row.module, (perModule.get(row.module) ?? 0) + 1)
  for (const [module, count] of perModule) await bumpCounter(tx, module, 'kv-keys', -count)
}

/** Deletes accounts' keys of every module (their erasure, or their account deleted); returns how many. */
export async function forgetKvOfAccounts(ctx: DataContext, accountIds: readonly string[]): Promise<number> {
  if (!accountIds.length) return 0
  const gone = await db(ctx).delete(t).where(inArray(t.accountId, [...accountIds])).returning({ module: t.module, key: t.key })
  await bumpRemovedKeys(db(ctx), gone)
  return gone.length
}

/** A module's keys as stored, for its backup before uninstalling and its export. */
export async function kvRowsOf(ctx: DataContext, plugin: string): Promise<(typeof moduleKvData.$inferSelect)[]> {
  return db(ctx).select().from(t).where(eq(t.module, plugin)).orderBy(asc(t.key))
}

/** Deletes every key of a module (uninstalling it, after its backup); returns how many. */
export async function forgetKv(ctx: DataContext, plugin: string): Promise<number> {
  const gone = await db(ctx).delete(t).where(eq(t.module, plugin)).returning({ key: t.key })
  if (gone.length) await bumpCounter(db(ctx), plugin, 'kv-keys', -gone.length)
  return gone.length
}

// The kv-keys counter kind (RS5h): recounted per module for the `core:counters` fill and the daily reconcile —
// the count on a write is the counter, this count runs once a day.
registerCounterKind('kv-keys', own(async (countDb) => {
  const rows = await countDb.select({ owner: t.module, value: count() }).from(t).groupBy(t.module)
  return rows.map(row => ({ owner: row.owner, value: row.value }))
}))

// A module's kv, its own keys and its accounts', backed up and forgotten when it is uninstalled (review foundation 1).
registerModuleOwnedData({
  key: 'kv',
  backup: own(async (db, plugin) => ({ [getTableName(moduleKvData)]: await kvRowsOf({ db }, plugin) })),
  forget: own(async (tx, plugin) => ({ kvKeys: await forgetKv({ db: tx }, plugin) }))
})
