import type { SealedCount } from '../../../../kernel/vault.ts'
import { teamAuthSecrets, type TeamAuthKeys } from './auth-common.ts'
import { reencryptTwoFactorValue } from './auth-loader.ts'
import { countTwoFactorValuesToReseal, replaceTwoFactorValues, twoFactorValuesToReseal } from './auth-store.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Two-factor secrets and backup codes while APP_SECRET is rotated (decision 0007 point 12). Better Auth encrypts them
 * with its versioned secrets (`teamAuthSecrets`): `$ba$<version>$<hex>`, or bare hex from before versions. The team's
 * Better Auth opens either with APP_SECRET and APP_SECRET_PREVIOUS; `rotate-secrets` encrypts them again with
 * APP_SECRET here, so the previous secrets can go. The encryption itself is auth.ts's (`reencryptTwoFactorValue`),
 * loaded on first use as Better Auth is.
 */

/** The prefix of a value Better Auth encrypted with the current secret: `$ba$<its version>$`. */
const currentPrefix = (keys: TeamAuthKeys) => `$ba$${teamAuthSecrets(keys).secrets[0]!.version}$`

/** How many team members' two-factor rows are not yet encrypted with APP_SECRET. */
export async function countOldTwoFactorSecrets(ctx: DataContext, keys: TeamAuthKeys): Promise<number> {
  return countTwoFactorValuesToReseal(db(ctx), currentPrefix(keys))
}

/**
 * Encrypts every two-factor secret and backup codes again with APP_SECRET, `batchSize` rows at a time (by id).
 * Idempotent: a row already encrypted with it is left alone. A row no key opens is counted as `unreadable` and kept
 * (its team member sets two-factor up again); one that changed meanwhile (set up again) is `skipped`, its new value
 * already the current key's.
 */
export async function resealTwoFactorSecrets(ctx: DataContext, keys: TeamAuthKeys, batchSize: number): Promise<SealedCount> {
  const prefix = currentPrefix(keys)
  const count: SealedCount = { resealed: 0, unreadable: 0, skipped: 0 }
  for (let after = ''; ;) {
    const rows = await twoFactorValuesToReseal(db(ctx), prefix, after, batchSize)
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
      if (await replaceTwoFactorValues(db(ctx), row, { secret, backupCodes })) count.resealed++
      else count.skipped++
    }
    if (rows.length < batchSize) return count
    after = rows[rows.length - 1]!.id
  }
}
