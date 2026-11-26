import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'

/*
 * Proof of consent (decision 0017 point 6, batch B3d): every banner configuration the site published, and a receipt per
 * choice for categories that need proof. Neither holds an IP address or a user agent.
 */

/** A category as the configuration log keeps it: everything the plugin declared, both languages, with its version. */
export interface LoggedConsentCategory {
  key: string
  version: string
  [field: string]: unknown
}

/**
 * Each distinct set of consent categories the site's banner asked about, with SHADE's version (the banner's own
 * words ship with it), when it went live and when the next one replaced it. Kept indefinitely: it holds no personal
 * data.
 */
export const consentConfigurations = pgTable('consent_configurations', {
  id: id(),
  /** A hash of the categories and SHADE's version: the same set seen again is a new row with the same hash. */
  hash: text('hash').notNull(),
  categories: jsonb('categories').$type<LoggedConsentCategory[]>().notNull(),
  shadeVersion: text('shade_version').notNull(),
  liveFrom: timestamp('live_from', { withTimezone: true }).notNull().defaultNow(),
  liveTo: timestamp('live_to', { withTimezone: true })
}, t => [index('consent_configurations_live_idx').on(t.liveTo)])

/** One category of a choice: its key, its version and whether the visitor allowed it. */
export interface ReceiptChoice {
  key: string
  version: string
  granted: boolean
}

/**
 * A choice on a banner that asked about a category needing proof: the random id the visitor's browser keeps with its
 * choice (every choice of one visitor shares it), the configuration it answered, each category with its version and
 * whether it was allowed, the user's account when they were signed in, and when. Kept 3 years (`consent-receipts`).
 */
export const consentReceipts = pgTable('consent_receipts', {
  id: id(),
  receiptId: uuid('receipt_id').notNull(),
  configurationId: uuid('configuration_id').notNull().references(() => consentConfigurations.id),
  choices: jsonb('choices').$type<ReceiptChoice[]>().notNull(),
  accountId: uuid('account_id'),
  createdAt: createdAt()
}, t => [
  index('consent_receipts_receipt_idx').on(t.receiptId),
  index('consent_receipts_account_idx').on(t.accountId),
  index('consent_receipts_created_idx').on(t.createdAt)
])
