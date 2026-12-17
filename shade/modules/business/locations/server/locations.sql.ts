import { sql } from 'drizzle-orm'
import { boolean, check, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../../kernel/db/columns.ts'

/*
 * Locations (decision 0002 point 21.3): the places of the business, each with its postal address. At most one is the
 * main location (a unique index), and there is one whenever there are any (the service keeps it so).
 */
export const locations = pgTable('locations', {
  id: id(),
  name: text('name').notNull(),
  line1: text('line1').notNull(),
  line2: text('line2'),
  /** Written its country's way (`1234 AB`). */
  postalCode: text('postal_code').notNull(),
  city: text('city').notNull(),
  region: text('region'),
  /** ISO 3166-1 alpha-2. */
  country: text('country').notNull(),
  main: boolean('main').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  uniqueIndex('locations_one_main_idx').on(t.main).where(sql`${t.main}`),
  check('locations_country_check', sql`${t.country} ~ '^[A-Z]{2}$'`)
])
