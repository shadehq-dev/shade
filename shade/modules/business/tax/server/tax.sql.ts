import { sql } from 'drizzle-orm'
import { boolean, check, date, numeric, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { teamMembers } from '../../../../modules/team/team/server/index.ts'

/*
 * Tax (decision 0002 point 21.6): the business's own VAT rates over the dated defaults, and whether VAT numbers are
 * checked in VIES.
 */

export const vatKindEnum = pgEnum('vat_kind', ['standard', 'reduced'])

/**
 * The business's own VAT rates (moved from commerce, V1a): per EU country and kind, the rate in force instead of the
 * default (null: the default), and one pending rate with the date it starts, from 00:00 that day in the site's time
 * zone. No row: the default.
 */
export const vatRates = pgTable('vat_rates', {
  country: text('country').notNull(),
  kind: vatKindEnum('kind').notNull(),
  rate: numeric('rate', { precision: 4, scale: 1, mode: 'number' }),
  pendingRate: numeric('pending_rate', { precision: 4, scale: 1, mode: 'number' }),
  pendingFrom: date('pending_from', { mode: 'string' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' })
}, t => [
  primaryKey({ columns: [t.country, t.kind] }),
  check('vat_rates_range_check', sql`(${t.rate} is null or ${t.rate} between 0 and 30) and (${t.pendingRate} is null or ${t.pendingRate} between 0 and 30)`),
  check('vat_rates_pending_check', sql`(${t.pendingRate} is null) = (${t.pendingFrom} is null)`)
])

/** Tax's settings, one row: whether VAT numbers are checked in VIES (an outside call, off by default). */
export const taxSettings = pgTable('tax_settings', {
  id: boolean('id').primaryKey().default(true),
  vies: boolean('vies').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' })
}, t => [check('tax_settings_one_row', sql`${t.id}`)])
