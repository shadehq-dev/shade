import { describe, expect, it } from 'vitest'
import {
  addMoney, allocateMoney, compareMoney, currencyDigits, divideRounded, formatMoney, isMoney, money, multiplyMoney, netOfGross, parseMoney,
  rateTenths, scaleMoney, subtractMoney, sumMoney, vatInGross, vatOnNet
} from '../../../../business/money/shared/money.ts'

const eur = (amount: number) => money(amount, 'EUR')

/** A small seeded generator (mulberry32), so a failing case can be replayed without a property-testing dependency. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const int = (next: () => number, max: number) => Math.floor(next() * (max + 1))

describe('money', () => {
  it('holds whole minor units and a known currency', () => {
    expect(eur(1250)).toEqual({ amount: 1250, currency: 'EUR' })
    expect(() => eur(12.5)).toThrow('whole number')
    expect(() => eur(Number.NaN)).toThrow()
    expect(() => eur(2 ** 60)).toThrow()
    expect(() => money(1, 'eur')).toThrow('ISO 4217')
    expect(Object.is(eur(-0).amount, 0)).toBe(true)
    expect(isMoney(eur(1))).toBe(true)
    expect(isMoney({ amount: 1.5, currency: 'EUR' })).toBe(false)
    expect([currencyDigits('EUR'), currencyDigits('JPY'), currencyDigits('BHD')]).toEqual([2, 0, 3])
  })

  it('does arithmetic and refuses to mix currencies', () => {
    expect(addMoney(eur(250), eur(100))).toEqual(eur(350))
    expect(subtractMoney(eur(250), eur(300))).toEqual(eur(-50))
    expect(multiplyMoney(eur(995), 3)).toEqual(eur(2985))
    expect(() => multiplyMoney(eur(995), 1.5)).toThrow()
    expect(sumMoney([eur(1), eur(2)], 'EUR')).toEqual(eur(3))
    expect(sumMoney([], 'USD')).toEqual(money(0, 'USD'))
    expect(compareMoney(eur(1), eur(2))).toBe(-1)
    expect(() => addMoney(eur(1), money(1, 'USD'))).toThrow('Cannot mix EUR and USD')
    expect(() => compareMoney(eur(1), money(1, 'USD'))).toThrow('Cannot mix')
  })

  describe('rounding', () => {
    it('rounds half-up at the edges, half away from zero', () => {
      const half = (n: number, d: number) => divideRounded(BigInt(n), BigInt(d))
      expect([half(1, 2), half(3, 2), half(5, 2), half(7, 3), half(5, 3), half(1, 3)]).toEqual([1n, 2n, 3n, 2n, 2n, 0n])
      expect([half(-1, 2), half(-3, 2), half(-5, 2), half(-7, 3)]).toEqual([-1n, -2n, -3n, -2n])
      expect(half(1, -2)).toBe(-1n)
      expect(() => half(1, 0)).toThrow()
    })

    it('rounds half-even when a rule says so', () => {
      const even = (n: number, d: number) => divideRounded(BigInt(n), BigInt(d), 'half-even')
      expect([even(1, 2), even(3, 2), even(5, 2), even(7, 2), even(-5, 2), even(7, 3)]).toEqual([0n, 2n, 2n, 4n, -2n, 2n])
    })

    it('gives exactly what Math.round gives on positive amounts (the shop result before the money type)', () => {
      const next = random(7)
      for (let i = 0; i < 5000; i++) {
        const a = int(next, 5_000_000)
        const b = 1 + int(next, 5_000_000)
        const n = int(next, 5_000_000)
        // Only compare where the float quotient is not a near-tie that a float could misplace.
        const exact = (a * n) / b
        if (Math.abs((exact % 1) - 0.5) < 1e-6) continue
        expect(scaleMoney(eur(a), n, b).amount).toBe(Math.round(exact))
      }
    })
  })

  describe('VAT', () => {
    it('takes VAT from gross with a rate of one decimal', () => {
      expect(vatInGross(eur(12100), 21)).toEqual(eur(2100))
      expect(vatInGross(eur(1000), 21)).toEqual(eur(174)) // 173.553…
      expect(vatInGross(eur(1055), 5.5)).toEqual(eur(55))
      expect(vatInGross(eur(1000), 25.5)).toEqual(eur(203)) // 203.188…
      expect(vatInGross(eur(1000), 0)).toEqual(eur(0))
      // 109 × 9 / 109 = 9 exactly; 5 × 21 / 121 = 0.867 rounds to 1; an exact half goes up: 1 × 100 / 200.
      expect(vatInGross(eur(109), 9)).toEqual(eur(9))
      expect(vatInGross(eur(5), 21)).toEqual(eur(1))
      expect(vatInGross(eur(1), 100)).toEqual(eur(1))
      expect(netOfGross(eur(12100), 21)).toEqual(eur(10000))
      expect(vatOnNet(eur(10000), 21)).toEqual(eur(2100))
      expect(vatOnNet(eur(1050), 5.5)).toEqual(eur(58)) // 57.75
    })

    it('refuses a rate with more than one decimal or below zero', () => {
      expect(rateTenths(21)).toBe(210)
      expect(rateTenths(13.5)).toBe(135)
      expect(() => rateTenths(5.25)).toThrow('one decimal')
      expect(() => rateTenths(-1)).toThrow()
      expect(() => rateTenths(Number.NaN)).toThrow()
    })

    it('keeps VAT between 0 and the gross amount for every rate', () => {
      const next = random(11)
      for (let i = 0; i < 2000; i++) {
        const gross = int(next, 10_000_000)
        const rate = int(next, 300) / 10
        const vat = vatInGross(eur(gross), rate).amount
        expect(vat).toBeGreaterThanOrEqual(0)
        expect(vat).toBeLessThanOrEqual(gross)
      }
    })
  })

  describe('allocation', () => {
    it('splits without losing a cent, in either mode', () => {
      expect(allocateMoney(eur(100), [1, 1, 1]).map(p => p.amount)).toEqual([34, 33, 33])
      expect(allocateMoney(eur(5), [1, 1], { remainder: 'largest-weight' }).map(p => p.amount)).toEqual([2, 3])
      expect(allocateMoney(eur(-100), [1, 1, 1]).map(p => p.amount)).toEqual([-34, -33, -33])
      expect(allocateMoney(eur(0), [3, 4]).map(p => p.amount)).toEqual([0, 0])
      expect(allocateMoney(eur(10), [0, 5]).map(p => p.amount)).toEqual([0, 10])
      expect(() => allocateMoney(eur(1), [])).toThrow()
      expect(() => allocateMoney(eur(1), [0, 0])).toThrow('zero')
      expect(() => allocateMoney(eur(1), [1, -1])).toThrow()
    })

    it('always adds up to the whole, in proportion (property)', () => {
      const next = random(3)
      for (let i = 0; i < 3000; i++) {
        const total = int(next, 2_000_000) - 1_000_000
        const weights = Array.from({ length: 1 + int(next, 6) }, () => int(next, 100_000))
        if (!weights.some(w => w !== 0)) weights[0] = 1
        for (const remainder of ['largest-remainder', 'largest-weight'] as const) {
          const parts = allocateMoney(eur(total), weights, { remainder })
          expect(parts).toHaveLength(weights.length)
          expect(parts.reduce((sum, p) => sum + p.amount, 0)).toBe(total)
          weights.forEach((w, k) => {
            // A part is within one unit (largest-remainder) or two (rounded parts plus the leftover) of its exact share.
            const exact = total * w / weights.reduce((a, b) => a + b, 0)
            expect(Math.abs(parts[k]!.amount - exact)).toBeLessThanOrEqual(remainder === 'largest-remainder' ? 1 : weights.length)
            if (w === 0 && remainder === 'largest-remainder') expect(parts[k]!.amount).toBe(0)
          })
        }
      }
    })
  })

  describe('writing and reading', () => {
    it('formats per locale', () => {
      expect(formatMoney(eur(1250), 'nl-NL').replace(/\s/g, ' ')).toBe('€ 12,50')
      expect(formatMoney(eur(123456), 'nl-NL').replace(/\s/g, ' ')).toBe('€ 1.234,56')
      expect(formatMoney(eur(1250), 'en-GB')).toBe('€12.50')
      expect(formatMoney(eur(-5), 'en-GB')).toBe('-€0.05')
      expect(formatMoney(money(1250, 'JPY'), 'en-GB')).toBe('JP¥1,250')
      expect(formatMoney(eur(Number.MAX_SAFE_INTEGER), 'en-GB')).toBe('€90,071,992,547,409.91')
    })

    it('reads what an admin types', () => {
      expect(parseMoney('12,50', 'EUR', 'nl-NL')).toEqual(eur(1250))
      expect(parseMoney('€ 1.234,5', 'EUR', 'nl-NL')).toEqual(eur(123450))
      expect(parseMoney('12', 'EUR', 'nl-NL')).toEqual(eur(1200))
      expect(parseMoney('-3,05', 'EUR', 'nl-NL')).toEqual(eur(-305))
      expect(parseMoney('12.50', 'EUR', 'en-GB')).toEqual(eur(1250))
      expect(parseMoney('€1,234.56', 'EUR', 'en-GB')).toEqual(eur(123456))
      expect(parseMoney('0.05', 'EUR', 'en-GB')).toEqual(eur(5))
      expect(parseMoney('1250', 'JPY', 'en-GB')).toEqual(money(1250, 'JPY'))
      for (const bad of ['', 'abc', '12,505', '1,2,3', '12,,5', '1.23.4,5', '€', '--1', '12 euro', '1.2345,00']) expect(parseMoney(bad, 'EUR', 'nl-NL'), bad).toBeNull()
      expect(parseMoney('12.505', 'EUR', 'en-GB')).toBeNull()
      expect(parseMoney('1.5', 'JPY', 'en-GB')).toBeNull()
    })

    it('reads back what it writes (property)', () => {
      const next = random(5)
      for (let i = 0; i < 500; i++) {
        const value = eur(int(next, 100_000_000) - 50_000_000)
        for (const locale of ['nl-NL', 'en-GB']) expect(parseMoney(formatMoney(value, locale), 'EUR', locale), `${locale} ${value.amount}`).toEqual(value)
      }
    })
  })
})
