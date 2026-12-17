import { sql } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import { requireModuleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { localParts } from '../../../../kernel/time.ts'
import { readSiteSettings } from '../../../../modules/settings/settings/server/index.ts'
import { numberSeries } from './numbering.sql.ts'
import { db } from './data.ts'

/*
 * Numbering (decision 0002 point 21.7): gap-free series per module per year, such as an invoice series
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
  /**
   * The first number of a new series (default 1): the first year's first number is this one. A country's rules may
   * set it (the country contract's `invoiceNumbering.firstNumber`, decision 0019 point 2.5): "no first number of a
   * series" leaves the gap at the start.
   */
  firstNumber?: number
}

export interface TakenNumber {
  /** `<year>-<sequence>`, the sequence padded to `digits`: `2026-0001`. */
  number: string
  year: number
  /** 1 for the year's first. */
  sequence: number
}

/**
 * The next number of the module's series `series` for the year of `at` in the site's time zone. Only in a
 * transaction (`inTransaction`, or `withDb(ctx, tx)`): the series' row stays locked until it commits, so a second
 * caller waits, and a rollback gives the number back. Only for the context SHADE made for a module: the series is that
 * module's own. A module's series stay when it is removed, so a module installed again never repeats a number.
 */
export async function nextNumber(ctx: ServiceContext, series: string, options: NextNumberOptions = {}): Promise<TakenNumber> {
  const owner = requireModuleOfContext(ctx, 'nextNumber')
  if (typeof series !== 'string' || !SERIES.test(series)) throw new Error(`A series is named with small letters, digits and hyphens: "${String(series)}" is not`)
  const digits = options.digits ?? 4
  if (!Number.isInteger(digits) || digits < 1 || digits > 12) throw new Error('A number has 1 to 12 digits')
  const firstNumber = options.firstNumber ?? 1
  if (!Number.isInteger(firstNumber) || firstNumber < 1 || firstNumber > 10 ** digits) throw new Error(`A series' first number is a whole number up to 10^digits: ${firstNumber} is not`)
  if (!(db(ctx) instanceof PgTransaction)) throw new Error('nextNumber needs a transaction (inTransaction, or withDb on one): outside one a rollback could leave a gap')
  const { timeZone } = await readSiteSettings(ctx)
  const year = Number(localParts(options.at ?? new Date(), timeZone).date.slice(0, 4))
  const [row] = await db(ctx).insert(numberSeries).values({ owner, series, year, last: firstNumber })
    .onConflictDoUpdate({ target: [numberSeries.owner, numberSeries.series, numberSeries.year], set: { last: sql`${numberSeries.last} + 1` } })
    .returning({ last: numberSeries.last })
  const sequence = row!.last
  return { number: `${year}-${String(sequence).padStart(digits, '0')}`, year, sequence }
}
