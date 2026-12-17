import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { inTransaction, type ServiceContext, withDb } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { localParts, zonedInstant } from '../../../../kernel/time.ts'
import { readSiteSettings } from '../../../../modules/settings/settings/server/index.ts'
import { EU_COUNTRIES, isEuCountry, type EuCountry } from '../../locations/shared/index.ts'
import { activeCountryRules } from '../../country/shared/index.ts'
import { EU_VAT_RATES, EU_VAT_RATES_AS_OF, VAT_KINDS, type VatKind, type VatRateTable } from '../shared/rates.ts'
import { VatRateChange, type VatRatesView } from '../shared/settings.ts'
import { taxSettings, vatRates } from './tax.sql.ts'
import { db } from './data.ts'

/*
 * The business's VAT rates (decision 0002 point 21.6; moved from commerce, V1a): the defaults (`EU_VAT_RATES`, dated
 * `EU_VAT_RATES_AS_OF`) unless the business set a rate of its own for a country and kind, now or from a date. A pending
 * rate is in force from 00:00 on its date in the site's time zone; modules read the rates in force when they charge
 * (`vatRatesAt`), so a sale just after midnight gets the new rate. What was charged keeps its rates.
 */

type Row = typeof vatRates.$inferSelect

const startOfDate = (date: string, timeZone: string): Date => zonedInstant(date, '00:00', timeZone)

/** A row as it stands at `at`: a pending rate whose start has passed is the rate in force, and nothing is pending. */
function settled(row: Pick<Row, 'rate' | 'pendingRate' | 'pendingFrom'>, at: Date, timeZone: string) {
  if (row.pendingFrom !== null && row.pendingRate !== null && at >= startOfDate(row.pendingFrom, timeZone)) {
    return { rate: row.pendingRate, pendingRate: null, pendingFrom: null }
  }
  return { rate: row.rate, pendingRate: row.pendingRate, pendingFrom: row.pendingFrom }
}

/** The rates in force at `at`, from the business's rows over the defaults. */
function ratesInForce(rows: readonly Pick<Row, 'country' | 'kind' | 'rate' | 'pendingRate' | 'pendingFrom'>[], at: Date, timeZone: string): VatRateTable {
  const table = Object.fromEntries(EU_COUNTRIES.map(country => [country, { ...EU_VAT_RATES[country] }])) as Record<EuCountry, Record<VatKind, number>>
  for (const row of rows) {
    const rate = settled(row, at, timeZone).rate
    if (rate !== null && isEuCountry(row.country)) table[row.country][row.kind] = rate
  }
  return table
}

/**
 * The rates in force at `at` (default now): what a module charges. No permission: the rates a cart shows are public.
 * For trusted modules' code (the SDK's `vatRatesAt`), in the caller's transaction when there is one.
 */
export async function vatRatesAt(ctx: { db: DbOrTx }, at = new Date()): Promise<VatRateTable> {
  const rows = await db(ctx).select().from(vatRates)
  const table = ratesInForce(rows, at, (await readSiteSettings(ctx)).timeZone)
  // A country module's VAT rules sit on top of the EU's rates (decision 0019 point 2.5): while `country-nl` is on, its Dutch rates apply to NL.
  for (const rules of activeCountryRules()) {
    if (isEuCountry(rules.vatRules.country)) Object.assign(table[rules.vatRules.country], rules.vatRules.rates)
  }
  return table
}

/** The VAT rates screen: per country and kind the default, the business's own rate in force, a pending one; and the VIES switch. Permission `settings.read`. */
export async function listVatRates(ctx: ServiceContext, now = new Date()): Promise<VatRatesView> {
  assertCan(ctx.actor, 'settings.read')
  const [rows, { timeZone }, [settings]] = await Promise.all([db(ctx).select().from(vatRates), readSiteSettings(ctx), db(ctx).select().from(taxSettings)])
  return {
    asOf: EU_VAT_RATES_AS_OF,
    timeZone,
    today: localParts(now, timeZone).date,
    countries: EU_COUNTRIES.map(country => ({
      country,
      ...Object.fromEntries(VAT_KINDS.map((kind) => {
        const row = rows.find(entry => entry.country === country && entry.kind === kind)
        const state = row ? settled(row, now, timeZone) : { rate: null, pendingRate: null, pendingFrom: null }
        const fallback = EU_VAT_RATES[country][kind]
        return [kind, {
          default: fallback,
          own: state.rate,
          current: state.rate ?? fallback,
          pending: state.pendingRate !== null && state.pendingFrom !== null ? { rate: state.pendingRate, from: state.pendingFrom } : null
        }]
      }))
    })) as VatRatesView['countries'],
    vies: settings?.vies ?? false
  }
}

const percent = (rate: number) => `${rate}%`

/**
 * Changes a country's rate of one kind. Permission `settings.update`. `rate` sets the business's own rate now (null:
 * back to the default), `pending` sets the rate from a later date or takes it away (null). Rates are 0–30 with at most
 * one decimal. Audited (`tax.vat-rates.update`) with the country, the kind and the rates.
 */
export async function setVatRate(ctx: ServiceContext, input: z.input<typeof VatRateChange>, now = new Date()): Promise<VatRatesView> {
  assertCan(ctx.actor, 'settings.update')
  const change = parseInput(VatRateChange, input)
  const { country, kind } = change
  const { timeZone } = await readSiteSettings(ctx)
  const today = localParts(now, timeZone).date
  if (change.pending && change.pending.from <= today) {
    throw validation(undefined, [{ path: 'pending.from', message: 'Start after today; a rate from today is set without a date', key: 'tax.errors.startAfterToday' }])
  }
  const fallback = EU_VAT_RATES[country][kind]

  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select().from(vatRates).where(and(eq(vatRates.country, country), eq(vatRates.kind, kind))).for('update')
    const before = row ? settled(row, now, timeZone) : { rate: null, pendingRate: null, pendingFrom: null }
    const after = { ...before }
    const said: string[] = []
    if (change.rate !== undefined) {
      after.rate = change.rate === fallback ? null : change.rate
      said.push(change.rate === null ? `back to the default ${percent(fallback)}` : `${percent(before.rate ?? fallback)} → ${percent(change.rate)}`)
    }
    if (change.pending !== undefined) {
      after.pendingRate = change.pending?.rate ?? null
      after.pendingFrom = change.pending?.from ?? null
      said.push(change.pending ? `${percent(change.pending.rate)} from ${change.pending.from}` : `pending ${percent(before.pendingRate ?? 0)} from ${before.pendingFrom ?? '?'} taken away`)
    }
    if (after.rate === null && after.pendingRate === null) {
      await tx.delete(vatRates).where(and(eq(vatRates.country, country), eq(vatRates.kind, kind)))
    } else {
      const values = { ...after, updatedAt: now, updatedBy: teamMemberIdOf(ctx) }
      await tx.insert(vatRates).values({ country, kind, ...values }).onConflictDoUpdate({ target: [vatRates.country, vatRates.kind], set: values })
    }
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'tax.vat-rates.update',
      targetType: 'vat-rate',
      targetId: `${country}-${kind}`,
      summary: `VAT rate ${country} ${kind}: ${said.join('; ')}`,
      meta: { country, kind, rate: after.rate ?? fallback, ...(after.pendingFrom ? { pendingRate: after.pendingRate, pendingFrom: after.pendingFrom } : {}) }
    })
  })
  return listVatRates(ctx, now)
}
