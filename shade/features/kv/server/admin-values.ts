import { and, eq, isNull } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { pluginKvData } from './kv.sql.ts'

/*
 * What the plugin manager asks kv for an admin's own values (decision 0004, point 20.2): the values of an untrusted
 * plugin's admin page are kept in the plugin's kv, under a key core makes. Not the capability's calls: these are core's,
 * after the caller's own permission check, so they work on the plugin named, whatever it declared.
 */

/**
 * Where an admin's own values live among a plugin's keys (`admin:<page>`, the plugin manager's `adminPageKey`). They
 * are core's, not the plugin's data: kv's retention purge leaves them alone (review F3).
 */
export const ADMIN_KV_PREFIX = 'admin:'

/** The value kept under `key` for the plugin, as a plain value of its own (not a user's); none when there is none. */
export async function readAdminKvValue(db: DbOrTx, plugin: string, key: string): Promise<unknown> {
  const d = pluginKvData
  const [stored] = await db.select({ value: d.value }).from(d).where(and(eq(d.plugin, plugin), eq(d.key, key), isNull(d.userId)))
  return stored?.value
}

/** Keeps `value` under `key` for the plugin: a plain value of its own, whatever the key held, never expiring. */
export async function writeAdminKvValue(db: DbOrTx, plugin: string, key: string, value: Record<string, unknown>): Promise<void> {
  if (!key.startsWith(ADMIN_KV_PREFIX)) throw new Error(`An admin's value is kept under ${ADMIN_KV_PREFIX}…, not ${key}`)
  const d = pluginKvData
  await db.insert(d).values({ plugin, key, value })
    .onConflictDoUpdate({ target: [d.plugin, d.key], set: { value, counter: null, userId: null, expiresAt: null, updatedAt: new Date() } })
}
