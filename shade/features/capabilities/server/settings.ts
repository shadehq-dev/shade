import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { openSealed } from '../../../kernel/vault'
import { SYSTEM_ACTOR_ID } from '../../audit/server'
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
  const values = { settings, secrets: Object.fromEntries(sealed), updatedBy: ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null }
  await tx.insert(capabilitySettings).values({ name, ...values })
    .onConflictDoUpdate({ target: capabilitySettings.name, set: { ...values, updatedAt: new Date() } })
  return changed
}
