import { describe, expect, it } from 'vitest'
import { money } from '../../../../modules/business/money/shared/index.ts'
import { formatVatRate, netOfGross, rateTenths, vatInGross, vatOnNet } from '../../../../modules/business/tax/shared/vat.ts'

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

describe('the VAT in an amount (decision 0002 point 21.6)', () => {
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

describe('writing a VAT rate', () => {
  it('writes a rate with its percent sign and at most one decimal', () => {
    expect(formatVatRate(21, 'nl-NL')).toBe('21%')
    expect(formatVatRate(5.5, 'nl-NL')).toBe('5,5%')
    expect(formatVatRate(5.5, 'en-GB')).toBe('5.5%')
  })
})
