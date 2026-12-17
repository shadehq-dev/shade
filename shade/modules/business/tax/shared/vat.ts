import { scaleMoney, subtractMoney, type Money, type Rounding } from '../../money/shared/index.ts'

/*
 * VAT arithmetic (decision 0002 point 21.6): the VAT inside a gross amount and on a net one, exact on the money type
 * (decision 0002 point 25), and how a rate is written. Browser-safe.
 */

/** A VAT rate in percent with at most one decimal as tenths of a percent: 21 → 210, 5.5 → 55. */
export function rateTenths(rate: number): number {
  const tenths = Math.round(rate * 10)
  if (!Number.isFinite(rate) || rate < 0 || Math.abs(rate * 10 - tenths) > 1e-6) throw new RangeError(`A VAT rate has at most one decimal, not ${rate}`)
  return tenths
}

/** The VAT inside a gross amount: `round(gross × rate / (100 + rate))`, the rate with at most one decimal. */
export function vatInGross(gross: Money, rate: number, rounding: Rounding = 'half-up'): Money {
  const tenths = rateTenths(rate)
  return scaleMoney(gross, tenths, 1000 + tenths, rounding)
}
/** A gross amount without its VAT. */
export const netOfGross = (gross: Money, rate: number, rounding: Rounding = 'half-up'): Money => subtractMoney(gross, vatInGross(gross, rate, rounding))
/** The VAT on a net amount: `round(net × rate / 100)`. */
export function vatOnNet(net: Money, rate: number, rounding: Rounding = 'half-up'): Money {
  return scaleMoney(net, rateTenths(rate), 1000, rounding)
}

/** A VAT rate with its percent sign, to one decimal at most (an invoice's way): `21%`, `5,5%` in `nl-NL`. */
export const formatVatRate = (rate: number, locale: string): string =>
  `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(rate)}%`
