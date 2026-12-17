/*
 * Money for modules (decision 0002 point 25, experimental in decision 0012): a money amount (`Money`, made by `money`) is
 * an integer of the currency's minor units with its ISO 4217 currency. Never a float: 12,50 euro is
 * `money(1250, 'EUR')`, `{ amount: 1250, currency: 'EUR' }`.
 * Browser-safe: plain integers, BigInt for the exact products and `Intl` for the currency's digits and its writing.
 *
 * The type and its formatting (`Money`, `money`, `isMoney`, `currencyDigits`, `formatMoney`, `Rounding`) are the runtime
 * library's (`kernel/money.ts`, RS9d), so every module may use them; this part re-exports them behind its front door and
 * keeps the rules of how a business works with money:
 *
 * - Arithmetic refuses to mix currencies and refuses a money amount that is not a safe integer.
 * - Rounding (`Rounding`, every function's `rounding`) is **half-up** (half away from zero, so a refund rounds like its charge), which is what Dutch VAT practice
 *   and `Math.round` on positive amounts give; `half-even` (banker's rounding) is there for a rule that says so.
 * - VAT rates have at most one decimal (21, 9, 5.5, 25.5), worked as tenths of a percent so no float is multiplied.
 */
import { currencyDigits, formatMoney, isMoney, money, type Money, type Rounding } from '../../../../kernel/money.ts'

export { currencyDigits, formatMoney, isMoney, money, type Money, type Rounding }

function same(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new RangeError(`Cannot mix ${a.currency} and ${b.currency}`)
}

export const addMoney = (a: Money, b: Money): Money => (same(a, b), money(a.amount + b.amount, a.currency))
export const subtractMoney = (a: Money, b: Money): Money => (same(a, b), money(a.amount - b.amount, a.currency))
export const negateMoney = (a: Money): Money => money(-a.amount, a.currency)
/** The sum of amounts; `currency` is the answer for an empty list. */
export const sumMoney = (list: readonly Money[], currency: string): Money => list.reduce(addMoney, money(0, currency))
/** A whole number of times a money amount (a unit price × a quantity). */
export function multiplyMoney(a: Money, times: number): Money {
  if (!Number.isSafeInteger(times)) throw new RangeError(`Multiply by a whole number, not ${times}`)
  return money(a.amount * times, a.currency)
}
/** −1, 0 or 1. */
export const compareMoney = (a: Money, b: Money): number => (same(a, b), Math.sign(a.amount - b.amount))
export const isZeroMoney = (a: Money): boolean => a.amount === 0

/** `numerator / denominator` rounded to a whole number, exactly (no float), by `rounding`. */
export function divideRounded(numerator: bigint, denominator: bigint, rounding: Rounding = 'half-up'): bigint {
  if (denominator === 0n) throw new RangeError('Division by zero')
  if (denominator < 0n) {
    numerator = -numerator
    denominator = -denominator
  }
  const negative = numerator < 0n
  const n = negative ? -numerator : numerator
  let quotient = n / denominator
  const twice = (n % denominator) * 2n
  // Half-up is half away from zero: the sign is put back after rounding the magnitude.
  if (twice > denominator || (twice === denominator && (rounding === 'half-up' || quotient % 2n === 1n))) quotient += 1n
  return negative ? -quotient : quotient
}

function fromBig(value: bigint, currency: string): Money {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('The amount is too large')
  return money(Number(value), currency)
}

/** `a × numerator / denominator`, rounded once (a share of a money amount: shipping in proportion to goods). */
export function scaleMoney(a: Money, numerator: number, denominator: number, rounding: Rounding = 'half-up'): Money {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) throw new RangeError('Scale by whole numbers')
  return fromBig(divideRounded(BigInt(a.amount) * BigInt(numerator), BigInt(denominator), rounding), a.currency)
}

export interface AllocateOptions {
  /**
   * Where the rounding leftovers go. `largest-remainder` (default) gives them, one minor unit each, to the parts that
   * lost the most; `largest-weight` rounds every part but the one with the largest weight (the first of equals) and
   * gives that one what is left, which is how the shop splits shipping over VAT rates.
   */
  remainder?: 'largest-remainder' | 'largest-weight'
  rounding?: Rounding
}

/**
 * Splits a money amount in proportion to whole-number weights, losing nothing: the parts always add up to it.
 * No weights, all weights zero or a negative weight is refused. Parts come back in the weights' order.
 */
export function allocateMoney(total: Money, weights: readonly number[], options: AllocateOptions = {}): Money[] {
  if (!weights.length) throw new RangeError('Nothing to allocate to')
  if (weights.some(w => !Number.isSafeInteger(w) || w < 0)) throw new RangeError('Weights are whole numbers from 0')
  const big = weights.map(BigInt)
  const all = big.reduce((a, b) => a + b, 0n)
  if (all === 0n) throw new RangeError('Every weight is zero')
  const amount = BigInt(total.amount)
  const parts: bigint[] = Array.from({ length: weights.length }, () => 0n)
  if ((options.remainder ?? 'largest-remainder') === 'largest-weight') {
    let largest = 0
    big.forEach((w, i) => {
      if (w > big[largest]!) largest = i
    })
    let left = amount
    big.forEach((w, i) => {
      if (i === largest) return
      parts[i] = divideRounded(amount * w, all, options.rounding)
      left -= parts[i]!
    })
    parts[largest] = left
  } else {
    // Floor each share (toward zero), then hand out the units left to the biggest fractions, the first of equals.
    const sign = amount < 0n ? -1n : 1n
    const magnitude = amount * sign
    const floors = big.map(w => (magnitude * w) / all)
    const fractions = big.map((w, i) => ({ i, rest: (magnitude * w) % all }))
    let left = magnitude - floors.reduce((a, b) => a + b, 0n)
    fractions.sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1))
    for (const { i } of fractions) {
      if (left === 0n) break
      floors[i]! += 1n
      left -= 1n
    }
    floors.forEach((v, i) => {
      parts[i] = v * sign
    })
  }
  return parts.map(p => fromBig(p, total.currency))
}

/**
 * What a person typed in an amount field, as money in `currency`, or null when it is not an amount: digits with the
 * locale's decimal separator and optional group separators, an optional minus, and the currency's symbol or code, which
 * is ignored. More decimals than the currency has is refused (never rounded silently).
 * `nl-NL`: `12,50`, `1.250,50`, `€ 12,50`; `en-GB`: `12.50`, `1,250.50`. Without a decimal part, `12` is twelve units.
 */
export function parseMoney(input: string, currency: string, locale: string): Money | null {
  const digits = currencyDigits(currency)
  const parts = new Intl.NumberFormat(locale, { style: 'decimal', useGrouping: true }).formatToParts(11111.1)
  const decimal = parts.find(p => p.type === 'decimal')?.value ?? '.'
  const group = parts.find(p => p.type === 'group')?.value ?? ','
  // The currency's symbol or code goes, wherever it stands (`€ -5,00` and `-€5,00` are both minus five).
  let text = input.replace(/[^\S ]/g, ' ')
  const symbols = new Set(new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(1).filter(p => p.type === 'currency').map(p => p.value))
  for (const symbol of [...symbols, currency]) text = text.split(symbol).join('')
  text = text.trim()
  const negative = /^[-−–]/.test(text)
  if (negative) text = text.slice(1).trim()
  // A space as group separator: any one space counts.
  const groupIsSpace = /^\s$/.test(group.replace(/[^\S ]/g, ' '))
  const at = text.indexOf(decimal)
  const wholeText = at === -1 ? text : text.slice(0, at)
  const fraction = at === -1 ? '' : text.slice(at + decimal.length)
  const wholeParts = groupIsSpace ? wholeText.split(/\s/) : wholeText.split(group)
  const grouped = wholeParts.length === 1 ? /^\d*$/.test(wholeText) : wholeParts.every((chunk, i) => (i === 0 ? /^\d{1,3}$/ : /^\d{3}$/).test(chunk))
  if (!grouped || !/^\d*$/.test(fraction) || fraction.length > digits) return null
  const whole = wholeParts.join('')
  if (!whole && !fraction) return null
  const minor = BigInt(`${whole || '0'}${fraction.padEnd(digits, '0')}`)
  return fromBig(negative ? -minor : minor, currency)
}
