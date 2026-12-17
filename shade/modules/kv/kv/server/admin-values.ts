import { and, eq, isNull } from 'drizzle-orm'
import { assertUnchangedSince, changedMeanwhile } from '../../../../kernel/errors.ts'
import { moduleKvData } from './kv.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * What the module manager asks kv for an admin's own values (decision 0003, point 20.2): the values of an untrusted
 * module's admin page are kept in the module's kv, under a key core makes. Not the capability's calls: these are core's,
 * after the caller's own permission check, so they work on the module named, whatever it declared.
 */

/**
 * Where an admin's own values live among a module's keys (`admin:<page>`, the module manager's `adminPageKey`). They
 * are core's, not the module's data: kv's retention purge leaves them alone (review F3).
 */
export const ADMIN_KV_PREFIX = 'admin:'

/** The value kept under `key` for the module, as a plain value of its own (not an account's), with when it was written; null when there is none. */
export async function readAdminKvValue(ctx: DataContext, plugin: string, key: string): Promise<{ value: unknown, updatedAt: Date } | null> {
  const d = moduleKvData
  const [stored] = await db(ctx).select({ value: d.value, updatedAt: d.updatedAt }).from(d).where(and(eq(d.module, plugin), eq(d.key, key), isNull(d.accountId)))
  return stored ?? null
}

/**
 * Keeps `value` under `key` for the module: a plain value of its own, whatever the key held, never expiring. In the
 * caller's transaction. With `baseUpdatedAt` (when the value the admin's page loaded was written, null for none), a
 * value written since is not overwritten: CONFLICT `common.errors.changedMeanwhile`.
 */
export async function writeAdminKvValue(ctx: DataContext, plugin: string, key: string, value: Record<string, unknown>, baseUpdatedAt?: string | null): Promise<void> {
  if (!key.startsWith(ADMIN_KV_PREFIX)) throw new Error(`An admin's value is kept under ${ADMIN_KV_PREFIX}…, not ${key}`)
  const d = moduleKvData
  const [current] = await db(ctx).select({ updatedAt: d.updatedAt }).from(d).where(and(eq(d.module, plugin), eq(d.key, key))).for('update')
  assertUnchangedSince(baseUpdatedAt, current?.updatedAt ?? null)
  if (!current && baseUpdatedAt !== undefined) {
    // Nothing was there when the page was loaded: a first value written meanwhile is someone else's.
    const [made] = await db(ctx).insert(d).values({ module: plugin, key, value }).onConflictDoNothing().returning({ key: d.key })
    if (!made) throw changedMeanwhile()
    return
  }
  await db(ctx).insert(d).values({ module: plugin, key, value })
    .onConflictDoUpdate({ target: [d.module, d.key], set: { value, counter: null, accountId: null, expiresAt: null, updatedAt: new Date() } })
}
