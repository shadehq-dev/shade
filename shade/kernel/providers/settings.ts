import { teamMemberIdOf } from '../actor.ts'
import type * as z from 'zod'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../context.ts'
import { advisoryLock, type DbOrTx } from '../db/index.ts'
import { openSealed } from '../vault.ts'
import { providerSettings } from './providers.sql.ts'
import { kernelData } from '../data/module-data.ts'

/*
 * Reading and writing a provider's settings (provider settings, decision 0013 point 1). Each validates its own;
 * this only stores them, sealing secrets with the vault and never returning them in the clear except to
 * server code that needs them (`readProviderSecrets`).
 */

interface StoredProviderSettings {
  settings: Record<string, unknown>
  /** Secret name → whether one is stored. */
  secrets: Record<string, boolean>
}

/** A provider's settings without secrets; empty when it was never set up. */
export async function readProviderSettings(db: DbOrTx, name: string): Promise<StoredProviderSettings> {
  db = kernelData.db({ db })
  const [row] = await db.select().from(providerSettings).where(eq(providerSettings.name, name))
  return { settings: row?.settings ?? {}, secrets: Object.fromEntries(Object.keys(row?.secrets ?? {}).map(key => [key, true])) }
}

/** A provider's secrets in the clear, for its own server code. Missing or unreadable ones are null. */
export async function readProviderSecrets(ctx: { db: DbOrTx, vault?: ServiceContext['vault'] }, name: string, keys: readonly string[]): Promise<Record<string, string | null>> {
  const [row] = await kernelData.db(ctx).select({ secrets: providerSettings.secrets }).from(providerSettings).where(eq(providerSettings.name, name))
  return Object.fromEntries(keys.map(key => [key, openSealed(ctx.vault, row?.secrets[key])]))
}

/**
 * Holds the lock of one provider's settings until `tx` ends. A caller that reads them to change them takes it before
 * it reads, so a save made meanwhile is never written over with what was read before it (the concurrency pass, 13
 * November 2026). `writeProviderSettings` takes it too: the lock is re-entrant in one transaction.
 */
export async function lockProviderSettings(tx: DbOrTx, name: string): Promise<void> {
  tx = kernelData.db({ db: tx })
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
  tx = kernelData.db({ db: tx })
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
 * Core's own state kept beside the providers' settings (review foundation 12): today only the module manager's mark of
 * the last secrets rotation (the alert rules, the retention periods and the backups' settings are in their parts'
 * own tables). Read through `schema`; a row that is missing or no longer fits reads as
 * `fallback`, so no part reads its row with casts of its own.
 */
export async function readCoreSettings<T>(db: DbOrTx, name: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  db = kernelData.db({ db })
  const parsed = schema.safeParse((await readProviderSettings(db, name)).settings)
  return parsed.success ? parsed.data : fallback
}

/** Writes core's own state under `name` (no secrets), as `writeProviderSettings` does. */
export async function writeCoreSettings<T extends Record<string, unknown>>(tx: DbOrTx, ctx: ServiceContext, name: string, value: T): Promise<void> {
  tx = kernelData.db({ db: tx })
  await writeProviderSettings(tx, ctx, name, value, {})
}
