import { describe, expect, it } from 'vitest'
import { IP_COUNTRY_DATA as SHIPPED } from '../../../../modules/business/locations/server/ip-countries.data.ts'
import { customerCountry } from '../../../../modules/business/locations/shared/evidence.ts'
import { countryOfIp, ipCountriesMonth, packIpCountries, useIpCountryData } from '../../../../modules/business/locations/server/ip-countries.ts'
import { IP_COUNTRY_DATA, CSV } from '../../../testing/fixtures/ip-countries.ts'

describe('the country of an IP address (decision 0002 point 21.3)', () => {
  it('gives the two-letter code of an IPv4 or IPv6 address in a range', () => {
    expect(countryOfIp('1.0.0.5', IP_COUNTRY_DATA)).toBe('AU')
    expect(countryOfIp('1.0.2.1', IP_COUNTRY_DATA)).toBe('AU')
    expect(countryOfIp('1.0.7.255', IP_COUNTRY_DATA)).toBe('CN')
    expect(countryOfIp('2.1.2.3', IP_COUNTRY_DATA)).toBe('FR')
    expect(countryOfIp('::ffff:2.1.2.3', IP_COUNTRY_DATA)).toBe('FR')
    expect(countryOfIp('2001:200:1::1', IP_COUNTRY_DATA)).toBe('JP')
    expect(countryOfIp('2A02:A410::5', IP_COUNTRY_DATA)).toBe('NL')
  })

  it('gives null between ranges, after the last, for what isn’t an address, and without data', () => {
    for (const ip of ['1.0.8.0', '0.0.0.1', '255.255.255.255', '2001:db8::1', '::1', 'not an address', '1.0.0.256', '1.0.0', '2001:200::1::1', '2001:200:1:1:1:1:1:1:1', '2001:200::g', '', null, undefined]) {
      expect(countryOfIp(ip, IP_COUNTRY_DATA)).toBeNull()
    }
    expect(countryOfIp('1.0.0.5', { month: null, countries: '', v4: '', v6: '' })).toBeNull()
  })

  it('makes the same data again from the CSV, merging neighbouring ranges of one country, and refuses a changed format', () => {
    expect(packIpCountries(CSV, '2026-11')).toEqual(IP_COUNTRY_DATA)
    // AU's two neighbouring ranges are one: the v4 list starts 0 (ZZ), 1.0.0.0 (AU), 1.0.4.0 (CN), 1.0.8.0 (ZZ)…
    expect(packIpCountries('1.0.0.0,1.0.0.255,AU\n1.0.1.0,1.0.1.255,AU\n', 'x').v4).toBe(packIpCountries('1.0.0.0,1.0.1.255,AU\n', 'x').v4)
    expect(() => packIpCountries('1.0.0.0;1.0.0.255;AU\n', 'x')).toThrow(/Line 1/)
    expect(() => packIpCountries('1.0.0.0,2001:db8::,AU\n', 'x')).toThrow(/Line 1/)
  })

  it('reads a test’s own data while it is stubbed, and the shipped data again after', () => {
    useIpCountryData(IP_COUNTRY_DATA)
    expect(countryOfIp('203.0.113.7')).toBe('NL')
    expect(ipCountriesMonth()).toBe('2026-11')
    useIpCountryData(null)
    expect(countryOfIp('203.0.113.7')).toBeNull()
  })

  it('is a piece of evidence of where a customer of digital services is, beside the billing address', () => {
    useIpCountryData(IP_COUNTRY_DATA)
    try {
      // 203.0.113.0/24 is NL in the test data; 10.0.0.1 is in no range and says nothing.
      expect(customerCountry([{ kind: 'billing-address', country: 'NL' }, { kind: 'ip-address', country: countryOfIp('203.0.113.9') }]).country).toBe('NL')
      expect(customerCountry([{ kind: 'billing-address', country: 'NL' }, { kind: 'ip-address', country: countryOfIp('10.0.0.1') }]).country).toBeNull()
      expect(customerCountry([{ kind: 'billing-address', country: 'DE' }, { kind: 'ip-address', country: countryOfIp('203.0.113.9') }])).toMatchObject({ country: null, contradicted: true })
    } finally {
      useIpCountryData(null)
    }
  })

  it('ships a month of data that knows long-standing addresses', () => {
    expect(SHIPPED.month).toMatch(/^\d{4}-\d{2}$/)
    expect(ipCountriesMonth()).toBe(SHIPPED.month)
    // APNIC's research network and the first WIDE block: allocated for decades, so any month's file has them.
    expect(countryOfIp('1.0.0.1', SHIPPED)).toBe('AU')
    expect(countryOfIp('2001:200::1', SHIPPED)).toBe('JP')
    expect(countryOfIp('10.0.0.1', SHIPPED)).toBeNull()
  })
})
