import { registerCountryRules } from '../../../business/country/shared/index.ts'
import { NL_COUNTRY_RULES } from '../shared/index.ts'

/*
 * The `country-nl` module (decision 0019 point 2.5): switched per instance, and while it is on it registers the
 * Netherlands' rules with the business module's country registry. The registry reads the module switch, so the
 * rules apply only while the module is on; switched off, the EU's defaults apply again. The tables stay the
 * business module's: this module reaches them through the business module's front door.
 */
registerCountryRules(NL_COUNTRY_RULES)

export { NL_COUNTRY_RULES }
