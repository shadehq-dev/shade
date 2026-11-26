import { isEuCountry, type EuCountry } from '../../locations/shared/index.ts'

/*
 * VAT categories and rates for the EU's 27 member states (decision 0002 point 21.6; moved out of commerce, K3 and V1).
 * A product, ticket or membership has a category; each country charges its own rate for it. The rates below are
 * defaults with a date, which the business's bookkeeper checks; they are never fetched (decision 0001 point 10).
 */

/** What is sold, for VAT: the same kind of goods or service has its own rate in each country. */
export const VAT_CATEGORIES = ['standard', 'reduced', 'zero'] as const
export type VatCategory = (typeof VAT_CATEGORIES)[number]

/** A stored category as a known one; anything else is refused rather than charged at a guess. */
export function toVatCategory(value: unknown): VatCategory {
  if ((VAT_CATEGORIES as readonly unknown[]).includes(value)) return value as VatCategory
  throw new Error(`Unknown VAT category ${JSON.stringify(value)}`)
}

/** The two rates a country charges by category: standard and the main reduced rate. */
export type VatKind = 'standard' | 'reduced'
export const VAT_KINDS: readonly VatKind[] = ['standard', 'reduced']
/** A rate per EU country and kind: the defaults, or the rates in force for a business. */
export type VatRateTable = Readonly<Record<EuCountry, Readonly<Record<VatKind, number>>>>

/**
 * When the default rates were last compared with the published rates (1 November 2026, against an aggregator's list,
 * not the European Commission's TEDB): defaults the business checks and can change. SHADE's release routine warns when
 * it is older than 12 months.
 */
export const EU_VAT_RATES_AS_OF = '2026-11-01'

/**
 * The default standard and (main) reduced rate per EU country, as of `EU_VAT_RATES_AS_OF`. A country without a reduced
 * rate (Denmark) charges its standard rate for the reduced category.
 */
export const EU_VAT_RATES: VatRateTable = {
  AT: { standard: 20, reduced: 10 },
  BE: { standard: 21, reduced: 6 },
  BG: { standard: 20, reduced: 9 },
  CY: { standard: 19, reduced: 9 },
  CZ: { standard: 21, reduced: 12 },
  DE: { standard: 19, reduced: 7 },
  DK: { standard: 25, reduced: 25 },
  EE: { standard: 24, reduced: 9 },
  ES: { standard: 21, reduced: 10 },
  // Reduced 13.5 from 1 January 2026.
  FI: { standard: 25.5, reduced: 13.5 },
  FR: { standard: 20, reduced: 5.5 },
  GR: { standard: 24, reduced: 13 },
  HR: { standard: 25, reduced: 13 },
  HU: { standard: 27, reduced: 18 },
  IE: { standard: 23, reduced: 13.5 },
  IT: { standard: 22, reduced: 10 },
  // The 9% rate ended on 1 January 2026: services 12%, books and some food 5%.
  LT: { standard: 21, reduced: 12 },
  LU: { standard: 17, reduced: 8 },
  LV: { standard: 21, reduced: 12 },
  MT: { standard: 18, reduced: 7 },
  NL: { standard: 21, reduced: 9 },
  PL: { standard: 23, reduced: 8 },
  PT: { standard: 23, reduced: 6 },
  RO: { standard: 21, reduced: 11 },
  // Food at 6% from 1 April 2026 until 31 December 2027 (temporary; then 12 again); hotels and restaurants stay 12%.
  SE: { standard: 25, reduced: 6 },
  SI: { standard: 22, reduced: 9.5 },
  SK: { standard: 23, reduced: 5 }
}

/**
 * The rate charged for a category: the home country's, or with One-Stop-Shop the EU customer's country's (`oss`). The
 * zero category is 0 everywhere.
 */
export function chargedRate(category: VatCategory, options: { home: EuCountry, country: string, oss: boolean, rates: VatRateTable }): number {
  if (category === 'zero') return 0
  const countryRates = options.oss && isEuCountry(options.country) ? options.rates[options.country] : undefined
  return (countryRates ?? options.rates[options.home])[category]
}
