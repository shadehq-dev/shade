import { isEuCountry, type EuCountry } from '../../locations/shared/index.ts'

/*
 * Where a sale is taxed (decision 0002 point 21.6, decision 0002 point 25): reverse charge for a business in another EU
 * country with a VAT number of that country, 0% for an export outside the EU. Browser-safe.
 */

/** VAT numbers per EU country, without spaces or dots, with the country prefix (Greece's is `EL`). */
const VAT_NUMBER_FORMATS: Readonly<Record<EuCountry, RegExp>> = {
  AT: /^ATU\d{8}$/,
  BE: /^BE[01]\d{9}$/,
  BG: /^BG\d{9,10}$/,
  CY: /^CY\d{8}[A-Z]$/,
  CZ: /^CZ\d{8,10}$/,
  DE: /^DE\d{9}$/,
  DK: /^DK\d{8}$/,
  EE: /^EE\d{9}$/,
  ES: /^ES[0-9A-Z]\d{7}[0-9A-Z]$/,
  FI: /^FI\d{8}$/,
  FR: /^FR[0-9A-HJ-NP-Z]{2}\d{9}$/,
  GR: /^EL\d{9}$/,
  HR: /^HR\d{11}$/,
  HU: /^HU\d{8}$/,
  IE: /^IE\d[0-9A-Z+*]\d{5}[A-Z]{1,2}$/,
  IT: /^IT\d{11}$/,
  LT: /^LT(\d{9}|\d{12})$/,
  LU: /^LU\d{8}$/,
  LV: /^LV\d{11}$/,
  MT: /^MT\d{8}$/,
  NL: /^NL\d{9}B\d{2}$/,
  PL: /^PL\d{10}$/,
  PT: /^PT\d{9}$/,
  RO: /^RO\d{2,10}$/,
  SE: /^SE\d{12}$/,
  SI: /^SI\d{8}$/,
  SK: /^SK\d{10}$/
}

/** `nl 0008.34.567 b01` → `NL001234567B01`. */
export const normalizeVatNumber = (value: string): string => value.toUpperCase().replace(/[\s.-]/g, '')

/** Whether a VAT number has the format of an EU country's numbers (the format only). */
export function isVatNumberOf(country: string, vatNumber: string): boolean {
  return isEuCountry(country) && VAT_NUMBER_FORMATS[country].test(normalizeVatNumber(vatNumber))
}

/** Outside the EU: an export, a supply at 0% (article 146 of the VAT Directive). */
export const isExport = (country: string): boolean => !isEuCountry(country)

/**
 * Reverse charge (article 196 of the VAT Directive): the buyer is a business in another EU country than the seller's,
 * with a VAT number of its country. The buyer owes the VAT; none is charged.
 */
export function isReverseCharge(sale: { home: EuCountry, country: string, vatNumber: string | null | undefined }): boolean {
  return sale.country !== sale.home && !!sale.vatNumber && isVatNumberOf(sale.country, sale.vatNumber)
}
