import { afterEach, describe, expect, it } from 'vitest'
import { activeCountryRules, countryRulesFor, EU_COUNTRY_RULES, registerCountryRules, type CountryRules } from '../../../../../modules/business/country/shared/index.ts'
// Registers the Netherlands' rules, as the API loads the country-nl module.
import '../../../../../modules/country-nl/country-nl/server/index.ts'
import { setModuleSwitch } from '../../../../../kernel/module-switch.ts'

/*
 * The country contract and registry (decision 0019 point 2.5, RS10b): a country module registers its rules when it
 * loads; the rules apply while the module is on, and with no country module on the EU's defaults apply. Several
 * country modules may be on at once.
 */
describe('the country contract and registry (decision 0019 point 2.5)', () => {
  afterEach(() => setModuleSwitch([]))

  it('uses the EU defaults while no country module is on', () => {
    setModuleSwitch(['country-nl'])
    expect(activeCountryRules()).toEqual([EU_COUNTRY_RULES])
    expect(countryRulesFor('NL')).toBe(EU_COUNTRY_RULES)
    // The EU defaults: no gap-free rule, the EU minimum retention of five years, the EU's minimum invoice fields, no rates of its own.
    expect(EU_COUNTRY_RULES.invoiceNumbering).toMatchObject({ gapFree: false })
    expect(EU_COUNTRY_RULES.retention.fiscalRecordsYears).toBe(5)
    expect(EU_COUNTRY_RULES.vatRules.rates).toEqual({})
  })

  it('applies a country module rules while it is on, and several country modules may be on at once', () => {
    expect(activeCountryRules().map(rules => rules.country)).toEqual(['NL'])
    expect(countryRulesFor('NL')).toMatchObject({ country: 'NL', module: 'country-nl' })
    // The Netherlands: gap-free yearly series from the first number, seven-year retention, the Dutch fields and VAT rates.
    const nl = countryRulesFor('NL')
    expect(nl.invoiceNumbering).toMatchObject({ yearlySeries: true, gapFree: true, firstNumber: 1 })
    expect(nl.retention.fiscalRecordsYears).toBe(7)
    expect(nl.invoiceFields).toContain('seller-vat-number')
    expect(nl.invoiceFields).toContain('seller-kvk-number')
    expect(nl.vatRules).toEqual({ country: 'NL', rates: { standard: 21, reduced: 9 } })
    // A second country module on at once registers beside it.
    const be: CountryRules = { country: 'BE', module: 'country-be', invoiceNumbering: { yearlySeries: true, gapFree: false }, invoiceFields: [...EU_COUNTRY_RULES.invoiceFields], retention: { fiscalRecordsYears: 7 }, vatRules: { country: 'BE', rates: {} } }
    registerCountryRules(be)
    expect(activeCountryRules().map(rules => rules.country).sort()).toEqual(['BE', 'NL'])
    expect(countryRulesFor('BE').module).toBe('country-be')
    // A country no module is on for gets the EU defaults.
    expect(countryRulesFor('DE')).toBe(EU_COUNTRY_RULES)
  })
})
