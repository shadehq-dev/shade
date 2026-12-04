import { accountReference } from '@shadestack/module-sdk/server'
import { pgTable, text } from 'drizzle-orm/pg-core'

/**
 * The probe's profile table (decision 0009 point 16): one row per account, keyed by it. Core finds, exports and erases
 * it with the account, so no personal data source of the probe's lists it.
 */
export const accountProbeProfiles = pgTable('account_probe_profiles', {
  accountId: accountReference('account_id').primaryKey(),
  nickname: text('nickname').notNull()
})
