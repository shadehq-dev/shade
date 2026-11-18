import { sql } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import { pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { localParts } from '../../../kernel/time.ts'
import { readSiteSettings } from '../../../features/settings/server/index.ts'
import { numberSeries } from './numbering.sql.ts'

/*
 * Numbering (decision 0055 point 7.7): gap-free series per plugin per year, such as an invoice series
 * (`2026-0001`, `2026-0002`…). A number is taken in the caller's transaction: it is only used once that commits, and a
 * rollback returns it, so a series never has a gap or a number twice.
 */

/** A series' name: small letters, digits and hyphens. */
const SERIES = /^[a-z][a-z0-9-]{0,39}$/

export interface NextNumberOptions {
  /** The moment the number is for (default now): its year in the site's time zone picks the year's series. */
  at?: Date
  /** How many digits the sequence is padded to (default 4: `2026-0001`); a longer sequence keeps all its digits. */
  digits?: number
}

export interface TakenNumber {
  /** `<year>-<sequence>`, the sequence padded to `digits`: `2026-0001`. */
  number: string
  year: number
  /** 1 for the year's first. */
  sequence: number
}

/**
 * The next number of the plugin's series `series` for the year of `at` in the site's time zone. Only in a
 * transaction (`inTransaction`, or `withDb(ctx, tx)`): the series' row stays locked until it commits, so a second
 * caller waits, and a rollback gives the number back. Only for the context SHADE made for a plugin: the series is that
 * plugin's own. A plugin's series stay when it is removed, so a plugin installed again never repeats a number.
 */
export async function nextNumber(ctx: ServiceContext, series: string, options: NextNumberOptions = {}): Promise<TakenNumber> {
  const owner = pluginOfContext(ctx)
  if (!owner) throw new Error('nextNumber needs the context SHADE gave the plugin’s code: not one made up')
  if (typeof series !== 'string' || !SERIES.test(series)) throw new Error(`A series is named with small letters, digits and hyphens: "${String(series)}" is not`)
  const digits = options.digits ?? 4
  if (!Number.isInteger(digits) || digits < 1 || digits > 12) throw new Error('A number has 1 to 12 digits')
  if (!(ctx.db instanceof PgTransaction)) throw new Error('nextNumber needs a transaction (inTransaction, or withDb on one): outside one a rollback could leave a gap')
  const { timeZone } = await readSiteSettings(ctx.db)
  const year = Number(localParts(options.at ?? new Date(), timeZone).date.slice(0, 4))
  const [row] = await ctx.db.insert(numberSeries).values({ owner, series, year, last: 1 })
    .onConflictDoUpdate({ target: [numberSeries.owner, numberSeries.series, numberSeries.year], set: { last: sql`${numberSeries.last} + 1` } })
    .returning({ last: numberSeries.last })
  const sequence = row!.last
  return { number: `${year}-${String(sequence).padStart(digits, '0')}`, year, sequence }
}
