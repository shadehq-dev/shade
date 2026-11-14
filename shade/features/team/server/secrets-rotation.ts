import { and, eq, gt, or, sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { SealedCount } from '../../../kernel/vault.ts'
import { teamAuthSecrets, type TeamAuthKeys } from './auth-common.ts'
import { reencryptTwoFactorValue } from './auth-loader.ts'
import { authTwoFactors } from './team.sql.ts'

/*
 * Two-factor secrets and backup codes while APP_SECRET is rotated (decision 0003 point 12). Better Auth encrypts them
 * with its versioned secrets (`teamAuthSecrets`): `$ba$<version>$<hex>`, or bare hex from before versions. The team's
 * Better Auth opens either with APP_SECRET and APP_SECRET_PREVIOUS; `rotate-secrets` encrypts them again with
 * APP_SECRET here, so the previous secrets can go. The encryption itself is auth.ts's (`reencryptTwoFactorValue`),
 * loaded on first use as Better Auth is.
 */

/** The prefix of a value Better Auth encrypted with the current secret: `$ba$<its version>$`. */
const currentPrefix = (keys: TeamAuthKeys) => `$ba$${teamAuthSecrets(keys).secrets[0]!.version}$`

/** How many team members' two-factor rows are not yet encrypted with APP_SECRET. */
export async function countOldTwoFactorSecrets(db: DbOrTx, keys: TeamAuthKeys): Promise<number> {
  const prefix = `${currentPrefix(keys)}%`
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(authTwoFactors)
    .where(sql`not (${authTwoFactors.secret} like ${prefix} and ${authTwoFactors.backupCodes} like ${prefix})`)
  return row?.count ?? 0
}

/**
 * Encrypts every two-factor secret and backup codes again with APP_SECRET, `batchSize` rows at a time (by id).
 * Idempotent: a row already encrypted with it is left alone. A row no key opens is counted as `unreadable` and kept
 * (its team member sets two-factor up again); one that changed meanwhile (set up again) is `skipped`, its new value
 * already the current key's.
 */
export async function resealTwoFactorSecrets(db: DbOrTx, keys: TeamAuthKeys, batchSize: number): Promise<SealedCount> {
  const prefix = `${currentPrefix(keys)}%`
  const count: SealedCount = { resealed: 0, unreadable: 0, skipped: 0 }
  for (let after = ''; ;) {
    const rows = await db.select({ id: authTwoFactors.id, secret: authTwoFactors.secret, backupCodes: authTwoFactors.backupCodes }).from(authTwoFactors)
      .where(and(after ? gt(authTwoFactors.id, after) : undefined, or(sql`${authTwoFactors.secret} not like ${prefix}`, sql`${authTwoFactors.backupCodes} not like ${prefix}`)))
      .orderBy(authTwoFactors.id).limit(batchSize)
    for (const row of rows) {
      let secret: string, backupCodes: string
      try {
        secret = await reencryptTwoFactorValue(row.secret, keys)
        backupCodes = await reencryptTwoFactorValue(row.backupCodes, keys)
      } catch {
        count.unreadable++
        continue
      }
      // Only if it is still what was read: a member who set two-factor up again meanwhile has a current value.
      const updated = await db.update(authTwoFactors).set({ secret, backupCodes })
        .where(and(eq(authTwoFactors.id, row.id), eq(authTwoFactors.secret, row.secret), eq(authTwoFactors.backupCodes, row.backupCodes)))
        .returning({ id: authTwoFactors.id })
      if (updated.length) count.resealed++
      else count.skipped++
    }
    if (rows.length < batchSize) return count
    after = rows[rows.length - 1]!.id
  }
}
