import { and, eq, gt } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { countOldSealed, resealRows, type SealedCount, type Vault } from '../../../kernel/vault.ts'
import { webhookEndpoints } from './webhooks.sql.ts'

/*
 * The addresses' signing secrets while APP_SECRET is rotated (decision 0003 point 12): counted and sealed again with the
 * current key by `rotate-secrets`. The secret itself stays the same, so receivers notice nothing.
 */

const sealedRows = (db: DbOrTx) => db.select({ key: webhookEndpoints.id, secret: webhookEndpoints.secretSealed }).from(webhookEndpoints)

/** How many addresses' signing secrets are not sealed with the vault's current key. */
export async function countOldWebhookSecrets(db: DbOrTx, vault: Vault): Promise<number> {
  return countOldSealed(vault, (await sealedRows(db)).map(row => ({ key: row.key, sealed: { secret: row.secret } })))
}

/** Seals every address's signing secret again with the vault's current key, `batchSize` addresses at a time. */
export async function resealWebhookSecrets(db: DbOrTx, vault: Vault, batchSize: number): Promise<SealedCount> {
  return resealRows(vault, batchSize,
    async (after, limit) => (await sealedRows(db).where(after === null ? undefined : gt(webhookEndpoints.id, after)).orderBy(webhookEndpoints.id).limit(limit))
      .map(row => ({ key: row.key, sealed: { secret: row.secret } })),
    async (key, before, after) => (await db.update(webhookEndpoints).set({ secretSealed: after.secret! })
      .where(and(eq(webhookEndpoints.id, key), eq(webhookEndpoints.secretSealed, before.secret!)))
      .returning({ id: webhookEndpoints.id })).length > 0)
}
