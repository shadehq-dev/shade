import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { activeCountryRules, countryRulesFor, EU_COUNTRY_RULES, type CountryRules } from '../shared/index.ts'
import { mainLocation } from '../../locations/server/index.ts'

/*
 * The country contract's front door (decision 0019 point 2.5): the rules in force, read by the business parts that
 * follow them — numbering, fiscal records and tax. With no country module on, the EU's defaults. A document names
 * the country whose rules made it: `homeCountryRules` picks the rules of the business's main location's country.
 */

export { activeCountryRules, countryRulesFor, EU_COUNTRY_RULES, type CountryRules }

/**
 * The rules that made this instance's documents: the main location's country's rules when a country module for that
 * country is on, else the EU's defaults. Null-safe: with no location yet, the EU's defaults.
 */
export async function homeCountryRules(ctx: { db: DbOrTx }): Promise<CountryRules> {
  const location = await mainLocation(ctx)
  return location?.address.country ? countryRulesFor(location.address.country) : EU_COUNTRY_RULES
}
