import type { CountryRules } from '../../../business/country/shared/index.ts'

/*
 * The Netherlands' rules (decision 0019 point 2.5), registered with the business module's country registry when the
 * `country-nl` module is on. Sources: the Belastingdienst's invoice requirements ("Factuurvereisten") and its
 * seven-year retention for fiscal records ("Bewaarplicht fiscale gegevens", seven years); the VAT rates are the
 * Dutch rates on top of the EU's table (`EU_VAT_RATES`, NL 21% standard and 9% reduced).
 */
export const NL_COUNTRY_RULES: CountryRules = {
  country: 'NL',
  module: 'country-nl',
  // Dutch invoice law asks a gap-free series, one per year, starting at the first number of the series.
  invoiceNumbering: { yearlySeries: true, gapFree: true, firstNumber: 1 },
  // The Belastingdienst's required invoice fields: the EU's minimum plus the seller's VAT number (btw-id) and its
  // KvK number, and the buyer's VAT number for an intra-Community supply.
  invoiceFields: ['seller-name', 'seller-address', 'seller-vat-number', 'seller-kvk-number', 'buyer-name', 'buyer-address', 'buyer-vat-number', 'invoice-number', 'issue-date', 'description', 'quantity', 'unit-price', 'vat-rate', 'vat-amount', 'total-incl-vat'],
  // Seven years for fiscal records, counted from the end of the year of issue.
  retention: { fiscalRecordsYears: 7 },
  // Dutch VAT on top of the EU's rates.
  vatRules: { country: 'NL', rates: { standard: 21, reduced: 9 } }
}
