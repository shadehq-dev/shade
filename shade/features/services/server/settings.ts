import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import type { DbOrTx } from '../../../platform/db'
import { openSealed } from '../../../platform/vault'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { serviceSettings } from './services.sql'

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
  const [row] = await db.select().from(serviceSettings).where(eq(serviceSettings.name, name))
  return { settings: row?.settings ?? {}, secrets: Object.fromEntries(Object.keys(row?.secrets ?? {}).map(key => [key, true])) }
}

/** A service's secrets in the clear, for its own server code. Missing or unreadable ones are null. */
export async function readServiceSecrets(ctx: Pick<ServiceContext, 'db' | 'vault'>, name: string, keys: readonly string[]): Promise<Record<string, string | null>> {
  const [row] = await ctx.db.select({ secrets: serviceSettings.secrets }).from(serviceSettings).where(eq(serviceSettings.name, name))
  return Object.fromEntries(keys.map(key => [key, openSealed(ctx.vault, row?.secrets[key])]))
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
  const [row] = await tx.select().from(serviceSettings).where(eq(serviceSettings.name, name))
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
  await tx.insert(serviceSettings).values({ name, ...values })
    .onConflictDoUpdate({ target: serviceSettings.name, set: { ...values, updatedAt: new Date() } })
  return changed
}
