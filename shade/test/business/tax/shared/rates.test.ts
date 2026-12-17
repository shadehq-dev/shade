import { describe, expect, it } from 'vitest'
import { EU_COUNTRIES } from '../../../../modules/business/locations/shared/index.ts'
import { chargedRate, EU_VAT_RATES, toVatCategory } from '../../../../modules/business/tax/shared/rates.ts'
import { isExport, isReverseCharge, isVatNumberOf, normalizeVatNumber } from '../../../../modules/business/tax/shared/supply.ts'

const rates = EU_VAT_RATES

describe('VAT categories and rates (decision 0002 point 21.6)', () => {
  it('has a rate of each kind for every EU country', () => {
    expect(Object.keys(EU_VAT_RATES).sort()).toEqual([...EU_COUNTRIES].sort())
  })

  it('reads a category, and refuses one it does not know', () => {
    expect(['standard', 'reduced', 'zero'].map(toVatCategory)).toEqual(['standard', 'reduced', 'zero'])
    expect(() => toVatCategory('21')).toThrow('Unknown VAT category "21"')
    expect(() => toVatCategory(null)).toThrow()
  })

  it('charges the home rate, or with One-Stop-Shop the customer’s EU country’s rate for the same category', () => {
    const at = (category: 'standard' | 'reduced' | 'zero', country: string, oss: boolean, table = rates) => chargedRate(category, { home: 'NL', country, oss, rates: table })
    expect(at('standard', 'BE', false)).toBe(21)
    expect(at('standard', 'DE', true)).toBe(19)
    expect(at('reduced', 'FR', true)).toBe(5.5)
    expect(at('zero', 'DE', true)).toBe(0)
    // Denmark has no reduced rate: its standard rate. Outside the EU One-Stop-Shop does not apply.
    expect(at('reduced', 'DK', true)).toBe(25)
    expect(at('standard', 'US', true)).toBe(21)
    // The business's own rates in force over the defaults.
    expect(at('standard', 'NL', false, { ...rates, NL: { standard: 22, reduced: 10 } })).toBe(22)
    // Another home country charges its own rates.
    expect(chargedRate('standard', { home: 'BE', country: 'NL', oss: false, rates })).toBe(21)
    expect(chargedRate('reduced', { home: 'BE', country: 'NL', oss: false, rates })).toBe(6)
  })
})

describe('where a sale is taxed (decision 0002 point 21.6)', () => {
  it('checks VAT numbers by the format of their country', () => {
    expect(normalizeVatNumber('de 123.456 789')).toBe('DE123456789')
    expect(isVatNumberOf('DE', 'de 123 456 789')).toBe(true)
    expect(isVatNumberOf('DE', 'BE0123456789')).toBe(false)
    expect(isVatNumberOf('NL', 'NL001234567B01')).toBe(true)
    // Greece's numbers start with EL; outside the EU there are no EU VAT numbers.
    expect(isVatNumberOf('GR', 'EL123456789')).toBe(true)
    expect(isVatNumberOf('GR', 'GR123456789')).toBe(false)
    expect(isVatNumberOf('GB', 'GB123456789')).toBe(false)
  })

  it('reverse-charges a business in another EU country with its country’s VAT number', () => {
    expect(isReverseCharge({ home: 'NL', country: 'DE', vatNumber: 'DE123456789' })).toBe(true)
    // A business in the home country pays the home VAT; a number that doesn't fit, or none, gets no reverse charge.
    expect(isReverseCharge({ home: 'NL', country: 'NL', vatNumber: 'NL001234567B01' })).toBe(false)
    expect(isReverseCharge({ home: 'NL', country: 'DE', vatNumber: 'DE12' })).toBe(false)
    expect(isReverseCharge({ home: 'NL', country: 'DE', vatNumber: null })).toBe(false)
    expect(isReverseCharge({ home: 'NL', country: 'CH', vatNumber: 'CHE123456789' })).toBe(false)
  })

  it('makes a sale outside the EU an export', () => {
    expect(isExport('US')).toBe(true)
    expect(isExport('CH')).toBe(true)
    expect(isExport('DE')).toBe(false)
  })
})
