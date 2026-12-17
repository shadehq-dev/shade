import { isModuleOn } from '../../../../kernel/module-switch.ts'

/*
 * The country contract (decision 0019 point 2.5): one fixed shape every country module registers, and the EU's
 * defaults when no country module is on. Several country modules may be on at once; a document names the country
 * whose rules made it. The rules are behaviour only: the tables stay the business module's, and a country module
 * reaches them through the business module's front door.
 */

/** How a country numbers its invoices. */
export interface InvoiceNumberingRules {
  /** One series per year, starting again at the first number each year (every rule set so far). */
  yearlySeries: boolean
  /**
   * Gap-free: no gap and no duplicate, as Dutch invoice law asks. The number is taken in the issuer's
   * transaction, so a rollback gives it back (numbering's `nextNumber`).
   */
  gapFree: boolean
  /** The first number of a series (default 1): "no first number of a series" leaves the gap at its start. */
  firstNumber?: number
}

/** What the law keeps, in whole years counted from the end of the year of issue. */
export interface RetentionRules {
  fiscalRecordsYears: number
}

/** The country's VAT rules on top of the EU's rates (`EU_VAT_RATES`): its own rates for its kinds. */
export interface VatRules {
  /** The country these rates are for (`NL`). */
  country: string
  /** The rates that differ from the EU defaults: `standard` and `reduced`. */
  rates: Partial<Record<'standard' | 'reduced', number>>
}

/** One country's rules: invoice numbering, the fields an invoice needs, retention periods and VAT rules. */
export interface CountryRules {
  /** The country the rules are for (`NL`); `EU` for the defaults. */
  country: string
  /** The module that registers the rules (`country-nl`); empty for the EU defaults, which need no module. */
  module: string
  invoiceNumbering: InvoiceNumberingRules
  /** The fields an invoice must show, as stable names (`seller-vat-number`, …). */
  invoiceFields: readonly string[]
  retention: RetentionRules
  vatRules: VatRules
}

/**
 * The EU's defaults, used while no country module is on: no gap-free rule for numbering, the EU's minimum
 * retention for fiscal records (the VAT Directive, 2006/112/EC art. 247, leaves the period to each member state;
 * five years is the shortest any of them sets), the EU VAT Directive's minimum invoice fields, and the EU's rates
 * (`EU_VAT_RATES` in `tax/shared/rates.ts`) as they stand.
 */
export const EU_COUNTRY_RULES: CountryRules = {
  country: 'EU',
  module: '',
  invoiceNumbering: { yearlySeries: true, gapFree: false },
  invoiceFields: ['seller-name', 'seller-address', 'buyer-name', 'buyer-address', 'invoice-number', 'issue-date', 'description', 'quantity', 'vat-rate', 'vat-amount', 'total-incl-vat'],
  retention: { fiscalRecordsYears: 5 },
  vatRules: { country: 'EU', rates: {} }
}

const registered: CountryRules[] = []

/** Registers a country's rules, called by a country module at import. Browser-safe: the switch is read, not set, here. */
export function registerCountryRules(rules: CountryRules): void {
  registered.push(rules)
}

/** Every registered country's rules. */
export function registeredCountryRules(): readonly CountryRules[] {
  return [...registered]
}

/**
 * The rules in force: every registered country module that is switched on, or the EU's defaults when none is.
 * Several country modules may be on at once; `countryRulesFor` picks one country's.
 */
export function activeCountryRules(): CountryRules[] {
  const on = registered.filter(rules => !rules.module || isModuleOn(rules.module))
  return on.length ? on : [EU_COUNTRY_RULES]
}

/** One country's rules in force, or the EU's defaults when no country module for it is on. */
export function countryRulesFor(country: string): CountryRules {
  return activeCountryRules().find(rules => rules.country === country) ?? EU_COUNTRY_RULES
}
