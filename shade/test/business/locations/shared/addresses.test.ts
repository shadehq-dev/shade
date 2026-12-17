import { describe, expect, it } from 'vitest'
import { formatAddress, isPostcodeOf, normalizePostcode, PostalAddress } from '../../../../modules/business/locations/shared/addresses.ts'
import { COUNTRIES, countryName, EU_COUNTRIES, isEuCountry } from '../../../../modules/business/locations/shared/countries.ts'

describe('countries (decision 0002 point 21.3)', () => {
  it('knows every ISO 3166-1 alpha-2 code once, and the 27 EU member states among them', () => {
    expect(COUNTRIES).toHaveLength(249)
    expect(new Set(COUNTRIES).size).toBe(249)
    expect(EU_COUNTRIES).toHaveLength(27)
    expect(isEuCountry('NL')).toBe(true)
    expect(isEuCountry('GB')).toBe(false)
    expect(isEuCountry('CH')).toBe(false)
  })

  it('names a country in a language', () => {
    expect(countryName('DE', 'nl')).toBe('Duitsland')
    expect(countryName('DE', 'en')).toBe('Germany')
  })
})

describe('postcodes and address formats (decision 0002 point 21.3)', () => {
  it('checks a postcode against its country where the format is known', () => {
    expect(isPostcodeOf('NL', '1234 ab')).toBe(true)
    expect(isPostcodeOf('NL', '0123 AB')).toBe(false)
    expect(isPostcodeOf('NL', '12345')).toBe(false)
    expect(isPostcodeOf('DE', '10115')).toBe(true)
    expect(isPostcodeOf('BE', '10115')).toBe(false)
    expect(isPostcodeOf('PL', '00-950')).toBe(true)
    expect(isPostcodeOf('GB', 'SW1A 1AA')).toBe(true)
    expect(isPostcodeOf('IE', 'D02 X285')).toBe(true)
    expect(isPostcodeOf('US', '12345-6789')).toBe(true)
    // A country whose format SHADE doesn't know takes any postcode.
    expect(isPostcodeOf('JP', '100-0001')).toBe(true)
  })

  it('writes a postcode its country’s way', () => {
    expect(normalizePostcode('NL', '1234ab')).toBe('1234 AB')
    expect(normalizePostcode('GB', 'sw1a1aa')).toBe('SW1A 1AA')
    expect(normalizePostcode('SE', '11455')).toBe('114 55')
    expect(normalizePostcode('DE', ' 10115 ')).toBe('10115')
    expect(normalizePostcode('JP', ' 100-0001 ')).toBe('100-0001')
  })

  it('refuses an address whose postcode is not its country’s, on the postcode', () => {
    const result = PostalAddress.safeParse({ line1: 'Dorpsstraat 1', postalCode: '10115', city: 'Utrecht', country: 'NL' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.path).toEqual(['postalCode'])
    expect(PostalAddress.safeParse({ line1: 'Dorpsstraat 1', postalCode: '1234AB', city: 'Utrecht', country: 'XX' }).success).toBe(false)
  })

  it('lays an address out the way its country writes it', () => {
    expect(formatAddress({ line1: 'Dorpsstraat 1', postalCode: '1234ab', city: 'Utrecht', country: 'NL' }, { locale: 'nl' }))
      .toEqual(['Dorpsstraat 1', '1234 AB Utrecht', 'Nederland'])
    expect(formatAddress({ line1: '10 Downing Street', postalCode: 'SW1A 2AA', city: 'London', country: 'GB' }, { locale: 'en', country: false }))
      .toEqual(['10 Downing Street', 'London', 'SW1A 2AA'])
    expect(formatAddress({ line1: '1 Main St', line2: 'Suite 2', postalCode: '12345', city: 'Springfield', region: 'IL', country: 'US' }, { locale: 'en', country: false }))
      .toEqual(['1 Main St', 'Suite 2', 'Springfield, IL 12345'])
  })
})
