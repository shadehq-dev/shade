import { teamMemberIdOf } from '../../../kernel/actor'
import type * as z from 'zod'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { openSealed } from '../../../kernel/vault'
import { capabilitySettings } from './capabilities.sql'

/*
 * Reading and writing a capability's settings (capability settings, decision 0010 point 4). Each validates its own;
 * this only stores them, sealing secrets with the vault and never returning them in the clear except to
 * server code that needs them (`readCapabilitySecrets`).
 */

export interface StoredCapabilitySettings {
  settings: Record<string, unknown>
  /** Secret name → whether one is stored. */
  secrets: Record<string, boolean>
}

/** A capability's settings without secrets; empty when it was never set up. */
export async function readCapabilitySettings(db: DbOrTx, name: string): Promise<StoredCapabilitySettings> {
  const [row] = await db.select().from(capabilitySettings).where(eq(capabilitySettings.name, name))
  return { settings: row?.settings ?? {}, secrets: Object.fromEntries(Object.keys(row?.secrets ?? {}).map(key => [key, true])) }
}

/** A capability's secrets in the clear, for its own server code. Missing or unreadable ones are null. */
export async function readCapabilitySecrets(ctx: Pick<ServiceContext, 'db' | 'vault'>, name: string, keys: readonly string[]): Promise<Record<string, string | null>> {
  const [row] = await ctx.db.select({ secrets: capabilitySettings.secrets }).from(capabilitySettings).where(eq(capabilitySettings.name, name))
  return Object.fromEntries(keys.map(key => [key, openSealed(ctx.vault, row?.secrets[key])]))
}

/**
 * Saves settings inside the caller's transaction. Secrets: a string replaces the stored value, `null` removes it,
 * absent keeps it. Returns the names of the secrets that changed (for the audit entry; never their values).
 */
export async function writeCapabilitySettings(
  tx: DbOrTx,
  ctx: ServiceContext,
  name: string,
  settings: Record<string, unknown>,
  secrets: Record<string, string | null | undefined>
): Promise<string[]> {
  const [row] = await tx.select().from(capabilitySettings).where(eq(capabilitySettings.name, name))
  const sealed = new Map(Object.entries(row?.secrets ?? {}))
  const changed: string[] = []
  for (const [key, value] of Object.entries(secrets)) {
    if (typeof value === 'string' && value.trim()) {
      if (!ctx.vault) throw new Error('Saving secret settings needs a vault in the ServiceContext')
      sealed.set(key, ctx.vault.seal(value.trim()))
      changed.push(key)
    } else if (value === null && sealed.delete(key)) {
      changed.push(key)
    }
  }
  const values = { settings, secrets: Object.fromEntries(sealed), updatedBy: teamMemberIdOf(ctx) }
  await tx.insert(capabilitySettings).values({ name, ...values })
    .onConflictDoUpdate({ target: capabilitySettings.name, set: { ...values, updatedAt: new Date() } })
  return changed
}

/**
 * Core's own state kept beside the capabilities' settings (review foundation 12): the retention periods, the alert
 * rules' switches, when the alerts last looked. Read through `schema`; a row that is missing or no longer fits reads as
 * `fallback`, so no part reads its row with casts of its own.
 */
export async function readCoreSettings<T>(db: DbOrTx, name: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  const parsed = schema.safeParse((await readCapabilitySettings(db, name)).settings)
  return parsed.success ? parsed.data : fallback
}

/** Writes core's own state under `name` (no secrets), as `writeCapabilitySettings` does. */
export async function writeCoreSettings<T extends Record<string, unknown>>(tx: DbOrTx, ctx: ServiceContext, name: string, value: T): Promise<void> {
  await writeCapabilitySettings(tx, ctx, name, value, {})
}
