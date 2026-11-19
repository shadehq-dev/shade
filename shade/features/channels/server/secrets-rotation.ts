import { and, eq, gt } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { countOldSealed, resealRows, type SealedCount, type Vault } from '../../../kernel/vault.ts'
import { channels } from './channels.sql.ts'

/*
 * The channels' secrets while APP_SECRET is rotated (decision 0003 point 12): counted and sealed again with the current
 * key by `rotate-secrets`. The secrets themselves stay the same, so the chats notice nothing.
 */

const sealedRows = (db: DbOrTx) => db.select({ key: channels.id, secret: channels.secretSealed }).from(channels)

/** How many channels' secrets are not sealed with the vault's current key. */
export async function countOldChannelSecrets(db: DbOrTx, vault: Vault): Promise<number> {
  return countOldSealed(vault, (await sealedRows(db)).map(row => ({ key: row.key, sealed: { secret: row.secret } })))
}

/** Seals every channel's secret again with the vault's current key, `batchSize` channels at a time. */
export async function resealChannelSecrets(db: DbOrTx, vault: Vault, batchSize: number): Promise<SealedCount> {
  return resealRows(vault, batchSize,
    async (after, limit) => (await sealedRows(db).where(after === null ? undefined : gt(channels.id, after)).orderBy(channels.id).limit(limit))
      .map(row => ({ key: row.key, sealed: { secret: row.secret } })),
    async (key, before, after) => (await db.update(channels).set({ secretSealed: after.secret! })
      .where(and(eq(channels.id, key), eq(channels.secretSealed, before.secret!)))
      .returning({ id: channels.id })).length > 0)
}
