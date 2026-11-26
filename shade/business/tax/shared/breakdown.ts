import { addMoney, allocateMoney, money, sumMoney } from '../../money/shared/index.ts'
import { vatInGross } from './vat.ts'

/*
 * The VAT in a sale per rate (decision 0002 point 21.6): what an order, an invoice and the One-Stop-Shop report list.
 * Amounts are gross (including VAT) in a currency's minor units. Shipping and other costs that follow the goods are
 * split in proportion to the goods at each rate (the Dutch tax office's rule for mixed sales). Browser-safe.
 */

export interface VatLine {
  /** The rate charged, in percent (21, 5.5, 25.5…). */
  rate: number
  /** Everything at this rate, including VAT, in minor units. */
  grossCents: number
  vatCents: number
}

/**
 * The VAT in a sale, per rate (highest rate first; rates without an amount left out). `lines`: each line's total
 * including VAT and its rate. `followingCents`: what follows the goods (shipping), including VAT, at `standardRate`
 * when there are no goods.
 */
export function vatBreakdown(lines: readonly { totalCents: number, vatRate: number }[], followingCents: number, standardRate: number, currency: string): VatLine[] {
  const at = (cents: number) => money(cents, currency)
  const gross = new Map<number, number>()
  for (const line of lines) gross.set(line.vatRate, addMoney(at(gross.get(line.vatRate) ?? 0), at(line.totalCents)).amount)
  const goods = sumMoney([...gross.values()].map(at), currency).amount

  if (followingCents > 0) {
    if (goods === 0) {
      gross.set(standardRate, addMoney(at(gross.get(standardRate) ?? 0), at(followingCents)).amount)
    } else {
      // Split by each rate's share of the goods; every share rounds half-up and the rate with the largest share (then
      // the highest rate) takes what rounding left, so the parts add up.
      const rates = [...gross.keys()].sort((a, b) => (gross.get(b)! - gross.get(a)!) || b - a)
      const shares = allocateMoney(at(followingCents), rates.map(rate => gross.get(rate)!), { remainder: 'largest-weight' })
      rates.forEach((rate, index) => gross.set(rate, addMoney(at(gross.get(rate)!), shares[index]!).amount))
    }
  }

  return [...gross]
    .filter(([, cents]) => cents > 0)
    .sort(([a], [b]) => b - a)
    .map(([rate, grossCents]) => ({ rate, grossCents, vatCents: vatInGross(at(grossCents), rate).amount }))
}

/** All the VAT in a breakdown. */
export const totalVat = (lines: readonly VatLine[], currency: string): number => sumMoney(lines.map(line => money(line.vatCents, currency)), currency).amount
