import { userReference } from '@shadestack/plugin-sdk/server'
import { pgTable, text } from 'drizzle-orm/pg-core'

/**
 * The probe's profile table (decision 0011 point 6): one row per account, keyed by it. Core finds, exports and erases
 * it with the account, so no personal data source of the probe's lists it.
 */
export const userProbeProfiles = pgTable('user_probe_profiles', {
  userId: userReference('user_id').primaryKey(),
  nickname: text('nickname').notNull()
})
