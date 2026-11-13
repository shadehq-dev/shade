import { teamMemberIdOf } from '../../../kernel/actor.ts'
import type * as z from 'zod'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../kernel/db/index.ts'
import { openSealed } from '../../../kernel/vault.ts'
import { providerSettings } from './providers.sql.ts'

/*
 * Reading and writing a provider's settings (provider settings, decision 0010 point 4). Each validates its own;
 * this only stores them, sealing secrets with the vault and never returning them in the clear except to
 * server code that needs them (`readProviderSecrets`).
 */

export interface StoredProviderSettings {
  settings: Record<string, unknown>
  /** Secret name → whether one is stored. */
  secrets: Record<string, boolean>
}

/** A provider's settings without secrets; empty when it was never set up. */
export async function readProviderSettings(db: DbOrTx, name: string): Promise<StoredProviderSettings> {
  const [row] = await db.select().from(providerSettings).where(eq(providerSettings.name, name))
  return { settings: row?.settings ?? {}, secrets: Object.fromEntries(Object.keys(row?.secrets ?? {}).map(key => [key, true])) }
}

/** A provider's secrets in the clear, for its own server code. Missing or unreadable ones are null. */
export async function readProviderSecrets(ctx: { db: DbOrTx, vault?: ServiceContext['vault'] }, name: string, keys: readonly string[]): Promise<Record<string, string | null>> {
  const [row] = await ctx.db.select({ secrets: providerSettings.secrets }).from(providerSettings).where(eq(providerSettings.name, name))
  return Object.fromEntries(keys.map(key => [key, openSealed(ctx.vault, row?.secrets[key])]))
}

/**
 * Holds the lock of one provider's settings until `tx` ends. A caller that reads them to change them takes it before
 * it reads, so a save made meanwhile is never written over with what was read before it (the concurrency pass, 13
 * November 2026). `writeProviderSettings` takes it too: the lock is re-entrant in one transaction.
 */
export async function lockProviderSettings(tx: DbOrTx, name: string): Promise<void> {
  await advisoryLock(tx, `provider:${name}`)
}

/**
 * Saves settings inside the caller's transaction, one save of a provider at a time (a lock per provider, so two saves,
 * or a save and a new webhook token, never drop each other's secret). Secrets: a string replaces the stored value
 * (trimmed), `null` removes it, absent keeps it; a blank string is a mistake of the caller, whose schema refuses it
 * (an Error, not a silent keep). Returns the names of the secrets that changed (for the audit entry; never their values).
 */
export async function writeProviderSettings(
  tx: DbOrTx,
  ctx: ServiceContext,
  name: string,
  settings: Record<string, unknown>,
  secrets: Record<string, string | null | undefined>
): Promise<string[]> {
  await lockProviderSettings(tx, name)
  const [row] = await tx.select().from(providerSettings).where(eq(providerSettings.name, name))
  const sealed = new Map(Object.entries(row?.secrets ?? {}))
  const changed: string[] = []
  for (const [key, value] of Object.entries(secrets)) {
    if (typeof value === 'string' && !value.trim()) throw new Error(`The secret ${key} of ${name} is blank: refuse it in the input's schema, or send null to remove it`)
    if (typeof value === 'string') {
      if (!ctx.vault) throw new Error('Saving secret settings needs a vault in the ServiceContext')
      sealed.set(key, ctx.vault.seal(value.trim()))
      changed.push(key)
    } else if (value === null && sealed.delete(key)) {
      changed.push(key)
    }
  }
  const values = { settings, secrets: Object.fromEntries(sealed), updatedBy: teamMemberIdOf(ctx) }
  await tx.insert(providerSettings).values({ name, ...values })
    .onConflictDoUpdate({ target: providerSettings.name, set: { ...values, updatedAt: new Date() } })
  return changed
}

/**
 * Core's own state kept beside the providers' settings (review foundation 12): the retention periods, the alert
 * rules' switches, when the alerts last looked. Read through `schema`; a row that is missing or no longer fits reads as
 * `fallback`, so no part reads its row with casts of its own.
 */
export async function readCoreSettings<T>(db: DbOrTx, name: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  const parsed = schema.safeParse((await readProviderSettings(db, name)).settings)
  return parsed.success ? parsed.data : fallback
}

/** Writes core's own state under `name` (no secrets), as `writeProviderSettings` does. */
export async function writeCoreSettings<T extends Record<string, unknown>>(tx: DbOrTx, ctx: ServiceContext, name: string, value: T): Promise<void> {
  await writeProviderSettings(tx, ctx, name, value, {})
}

/**
 * Changes core's own state under `name` in the caller's transaction: locks it, reads it (as `readCoreSettings`), then
 * writes what `change` makes of it; `change` answers null to leave it as it is. Two changes at the same moment each
 * keep the other's (the alert rules, the retention periods, the backups' settings). Returns the value read and the
 * value written (null when nothing was).
 */
export async function updateCoreSettings<T extends Record<string, unknown>>(
  tx: DbOrTx,
  ctx: ServiceContext,
  name: string,
  schema: z.ZodType<T>,
  fallback: T,
  change: (current: T) => T | null
): Promise<{ before: T, after: T | null }> {
  await lockProviderSettings(tx, name)
  const before = await readCoreSettings(tx, name, schema, fallback)
  const after = change(before)
  if (after) await writeCoreSettings(tx, ctx, name, after)
  return { before, after }
}
