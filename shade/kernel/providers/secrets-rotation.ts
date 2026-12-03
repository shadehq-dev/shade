import { and, eq, gt, ne, sql } from 'drizzle-orm'
import type { DbOrTx } from '../db/index.ts'
import { countOldSealed, resealRows, type SealedCount, type Vault } from '../vault.ts'
import { providerSettings } from './providers.sql.ts'
import { kernelData } from '../data/module-data.ts'

/*
 * The providers' sealed secrets (an SMTP password, a payment key) while APP_SECRET is rotated (decision 0007 point 12):
 * counted and sealed again with the current key by `rotate-secrets`.
 */

/** How many providers' secrets are not sealed with the vault's current key. */
export async function countOldProviderSecrets(db: DbOrTx, vault: Vault): Promise<number> {
  db = kernelData.db({ db })
  const rows = await db.select({ key: providerSettings.name, sealed: providerSettings.secrets }).from(providerSettings)
  return countOldSealed(vault, rows)
}

/** Up to `limit` providers' sealed secrets, for the doctor's check that they open (`sampleSealedValues`). */
export async function sampleProviderSecrets(db: DbOrTx, limit: number): Promise<string[]> {
  const rows = await kernelData.db({ db }).select({ sealed: providerSettings.secrets }).from(providerSettings)
    .where(ne(providerSettings.secrets, {})).limit(limit)
  return rows.flatMap(row => Object.values(row.sealed))
}

/** Seals every provider's secrets again with the vault's current key, `batchSize` rows at a time. */
export async function resealProviderSecrets(db: DbOrTx, vault: Vault, batchSize: number): Promise<SealedCount> {
  db = kernelData.db({ db })
  return resealRows(vault, batchSize,
    (after, limit) => db.select({ key: providerSettings.name, sealed: providerSettings.secrets }).from(providerSettings)
      .where(after === null ? undefined : gt(providerSettings.name, after)).orderBy(providerSettings.name).limit(limit),
    async (key, before, after) => (await db.update(providerSettings).set({ secrets: after })
      .where(and(eq(providerSettings.name, key), sql`${providerSettings.secrets} = ${JSON.stringify(before)}::jsonb`))
      .returning({ name: providerSettings.name })).length > 0)
}
