import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'

/*
 * Reading and writing a foundation service's settings (decision 0012). Services validate their own settings;
 * this only stores them, sealing secrets with the vault and never returning them in the clear except to
 * server code that needs them (`readServiceSecrets`).
 */

export interface StoredServiceSettings {
  settings: Record<string, unknown>
  /** Secret name → whether one is stored. */
  secrets: Record<string, boolean>
}

/** A service's settings without secrets; empty when it was never set up. */
export async function readServiceSettings(db: DbOrTx, name: string): Promise<StoredServiceSettings> {
  const [row] = await db.select().from(tables.serviceSettings).where(eq(tables.serviceSettings.name, name))
  return { settings: row?.settings ?? {}, secrets: Object.fromEntries(Object.keys(row?.secrets ?? {}).map(key => [key, true])) }
}

/** A service's secrets in the clear, for its own server code. Missing or unreadable ones are null. */
export async function readServiceSecrets(ctx: Pick<ServiceContext, 'db' | 'vault'>, name: string, keys: readonly string[]): Promise<Record<string, string | null>> {
  const [row] = await ctx.db.select({ secrets: tables.serviceSettings.secrets }).from(tables.serviceSettings).where(eq(tables.serviceSettings.name, name))
  return Object.fromEntries(keys.map((key) => {
    const sealed = row?.secrets[key]
    if (!sealed || !ctx.vault) return [key, null]
    try {
      return [key, ctx.vault.open(sealed)]
    } catch {
      // Sealed with another APP_SECRET: has to be entered again.
      return [key, null]
    }
  }))
}

/**
 * Saves settings inside the caller's transaction. Secrets: a string replaces the stored value, `null` removes it,
 * absent keeps it. Returns the names of the secrets that changed (for the audit entry; never their values).
 */
export async function writeServiceSettings(
  tx: DbOrTx,
  ctx: ServiceContext,
  name: string,
  settings: Record<string, unknown>,
  secrets: Record<string, string | null | undefined>
): Promise<string[]> {
  const [row] = await tx.select().from(tables.serviceSettings).where(eq(tables.serviceSettings.name, name))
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
  const values = { settings, secrets: Object.fromEntries(sealed), updatedBy: ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null }
  await tx.insert(tables.serviceSettings).values({ name, ...values })
    .onConflictDoUpdate({ target: tables.serviceSettings.name, set: { ...values, updatedAt: new Date() } })
  return changed
}
