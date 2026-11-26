import * as z from 'zod'
import { EU_COUNTRIES, type EuCountry } from '../../locations/shared/index.ts'

/*
 * The VAT rates screen and the VIES switch (decision 0002 point 21.6): what the admin sends and gets. Browser-safe.
 */

/** A VAT rate a business sets: 0–30, at most one decimal (25.5, 13.5). */
export const VatRateValue = z.number().min(0).max(30)
  .refine(rate => Math.abs(rate * 10 - Math.round(rate * 10)) < 1e-9, { message: 'At most one decimal', params: { key: 'tax.errors.oneDecimal' } })

/**
 * A change to a country's rate of one kind: `rate` the business's own rate from now (null: the default again),
 * `pending` a rate from a later date, 00:00 in the site's time zone (null: none pending).
 */
export const VatRateChange = z.object({
  country: z.enum(EU_COUNTRIES),
  kind: z.enum(['standard', 'reduced']),
  rate: VatRateValue.nullable().optional(),
  pending: z.object({ rate: VatRateValue, from: z.iso.date() }).nullable().optional()
}).refine(change => change.rate !== undefined || change.pending !== undefined, { message: 'Nothing to change', params: { key: 'tax.errors.nothingToChange' } })
export type VatRateChange = z.infer<typeof VatRateChange>

/** One rate on the screen: the default, the business's own in force (null: the default), what is charged now, a pending one. */
export interface VatRateState {
  default: number
  own: number | null
  current: number
  pending: { rate: number, from: string } | null
}

/** The VAT rates screen: the defaults' date, the site's time zone and today in it, each country's two rates, and the VIES switch. */
export interface VatRatesView {
  asOf: string
  timeZone: string
  today: string
  countries: ({ country: EuCountry } & Record<'standard' | 'reduced', VatRateState>)[]
  /** VAT numbers are checked in VIES (an outside call to the European Commission), off by default. */
  vies: boolean
}

export const VatNumberCheckInput = z.object({ vies: z.boolean() })

/**
 * How a VAT number was checked: `vies` (VIES answered), `format` (VIES is off: the format decided) or `format-vies-unanswered`
 * (VIES is on but did not answer: the format decided).
 */
export const VAT_NUMBER_CHECKS = ['vies', 'format', 'format-vies-unanswered'] as const
export type VatNumberCheckedBy = (typeof VAT_NUMBER_CHECKS)[number]
export interface VatNumberCheck {
  valid: boolean
  checkedBy: VatNumberCheckedBy
}

/** A calendar quarter: `2026-Q4`. */
export const Quarter = z.string().regex(/^\d{4}-Q[1-4]$/, 'A quarter such as 2026-Q4')

/** One line of the One-Stop-Shop report: an EU country and rate, the taxable amount (without VAT) and the VAT. */
export interface OssLine {
  country: EuCountry
  rate: number
  taxableCents: number
  vatCents: number
}

/** The One-Stop-Shop report of a quarter, in the business's currency, and the plugins it counted. */
export interface OssReport {
  quarter: string
  from: string
  to: string
  currency: string
  lines: OssLine[]
  sources: string[]
}
