/*
 * Money's type and its formatting, in the runtime library (decision 0019 point 1.2): every module may use them, so
 * the content module's money field kind needs no business part. The arithmetic and the rules of how a business works
 * with money (rounding policy, VAT, allocation) stay in `modules/business/money`.
 *
 * A money amount (`Money`, made by `money`) is an integer of the currency's minor units with its ISO 4217 currency.
 * Never a float: 12,50 euro is `money(1250, 'EUR')`, `{ amount: 1250, currency: 'EUR' }`.
 * Browser-safe: plain integers and `Intl` for the currency's digits and its writing.
 */

/** A money amount: minor units (cents) and the ISO 4217 currency code. A plain object, so it travels as JSON. */
export interface Money {
  /** Minor units: a safe integer, negative for a credit or a refund. */
  readonly amount: number
  /** Upper-case ISO 4217 code: `EUR`. */
  readonly currency: string
}

export type Rounding = 'half-up' | 'half-even'

const digitsCache = new Map<string, number>()

/** How many decimals a currency has: 2 for EUR, 0 for JPY, 3 for BHD (from `Intl`, which follows ISO 4217). */
export function currencyDigits(currency: string): number {
  const known = digitsCache.get(currency)
  if (known !== undefined) return known
  if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError(`Not an ISO 4217 currency code: ${JSON.stringify(currency)}`)
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  digitsCache.set(currency, digits)
  return digits
}

/** An amount of minor units in a currency. Throws for a fraction, a non-finite or unsafe number, or a bad code. */
export function money(amount: number, currency: string): Money {
  if (!Number.isSafeInteger(amount)) throw new RangeError(`An amount is a whole number of minor units, not ${amount}`)
  currencyDigits(currency)
  return { amount: amount === 0 ? 0 : amount, currency }
}

export const isMoney = (value: unknown): value is Money =>
  typeof value === 'object' && value !== null && Number.isSafeInteger((value as Money).amount) && typeof (value as Money).currency === 'string' && /^[A-Z]{3}$/.test((value as Money).currency)

/** An amount in the locale's way: `1250` EUR is `€ 12,50` in `nl-NL` and `€12.50` in `en-GB`. */
export function formatMoney(value: Money, locale: string): string {
  const digits = currencyDigits(value.currency)
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: value.currency })
  // Whole minor units to a decimal string, exactly, so a big amount never goes through a float division.
  const text = String(Math.abs(value.amount)).padStart(digits + 1, '0')
  const decimal = digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text
  return format.format(`${value.amount < 0 ? '-' : ''}${decimal}` as `${number}`)
}
