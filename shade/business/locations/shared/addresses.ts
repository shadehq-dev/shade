import * as z from 'zod'
import { countryName, isCountry, type Country } from './countries.ts'

/*
 * Postal addresses (decision 0002 point 21.3): postcode checks and address formats per country. A postcode is checked
 * where its country's format is known (the EU's 27 and the countries shops most often ship to) and only measured
 * elsewhere. Browser-safe: the admin, a plugin's checkout and its invoices use the same rules.
 */

interface PostcodeRule {
  /** The postcode without spaces, in capitals. */
  pattern: RegExp
  /** Where the written space goes, counted from the end (NL `1234 AB`: 2); none when it has no space. */
  spaceFromEnd?: number
}

const POSTCODES: Partial<Record<Country, PostcodeRule>> = {
  AT: { pattern: /^\d{4}$/ },
  AU: { pattern: /^\d{4}$/ },
  BE: { pattern: /^\d{4}$/ },
  BG: { pattern: /^\d{4}$/ },
  CA: { pattern: /^[A-Z]\d[A-Z]\d[A-Z]\d$/, spaceFromEnd: 3 },
  CH: { pattern: /^\d{4}$/ },
  CY: { pattern: /^\d{4}$/ },
  CZ: { pattern: /^\d{5}$/, spaceFromEnd: 2 },
  DE: { pattern: /^\d{5}$/ },
  DK: { pattern: /^\d{4}$/ },
  EE: { pattern: /^\d{5}$/ },
  ES: { pattern: /^\d{5}$/ },
  FI: { pattern: /^\d{5}$/ },
  FR: { pattern: /^\d{5}$/ },
  GB: { pattern: /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/, spaceFromEnd: 3 },
  GR: { pattern: /^\d{5}$/, spaceFromEnd: 2 },
  HR: { pattern: /^\d{5}$/ },
  HU: { pattern: /^\d{4}$/ },
  // An Eircode: a routing key, then a unique identifier.
  IE: { pattern: /^(?:[AC-FHKNPRTV-Y]\d{2}|D6W)[\dAC-FHKNPRTV-Y]{4}$/, spaceFromEnd: 4 },
  IS: { pattern: /^\d{3}$/ },
  IT: { pattern: /^\d{5}$/ },
  LI: { pattern: /^94(?:8[5-9]|9[0-8])$/ },
  LT: { pattern: /^(?:LT-)?\d{5}$/ },
  LU: { pattern: /^(?:L-)?\d{4}$/ },
  LV: { pattern: /^(?:LV-)?\d{4}$/ },
  MT: { pattern: /^[A-Z]{3}\d{4}$/, spaceFromEnd: 4 },
  NL: { pattern: /^[1-9]\d{3}[A-Z]{2}$/, spaceFromEnd: 2 },
  NO: { pattern: /^\d{4}$/ },
  PL: { pattern: /^\d{2}-\d{3}$/ },
  PT: { pattern: /^\d{4}-\d{3}$/ },
  RO: { pattern: /^\d{6}$/ },
  SE: { pattern: /^\d{5}$/, spaceFromEnd: 2 },
  SI: { pattern: /^(?:SI-)?\d{4}$/ },
  SK: { pattern: /^\d{5}$/, spaceFromEnd: 2 },
  US: { pattern: /^\d{5}(?:-\d{4})?$/ }
}

const compact = (postcode: string) => postcode.replace(/\s+/g, '').toUpperCase()
const ruleOf = (country: string) => (isCountry(country) ? POSTCODES[country] : undefined)

/** Whether a postcode is one of its country's: any postcode for a country whose format SHADE doesn't know. */
export function isPostcodeOf(country: string, postcode: string): boolean {
  const rule = ruleOf(country)
  return rule ? rule.pattern.test(compact(postcode)) : postcode.trim().length > 0
}

/** A postcode written its country's way (`1234ab` in NL: `1234 AB`); trimmed as given where the format is unknown or it doesn't match. */
export function normalizePostcode(country: string, postcode: string): string {
  const rule = ruleOf(country)
  const code = compact(postcode)
  if (!rule || !rule.pattern.test(code)) return postcode.trim().replace(/\s+/g, ' ')
  return rule.spaceFromEnd ? `${code.slice(0, -rule.spaceFromEnd)} ${code.slice(-rule.spaceFromEnd)}` : code
}

/**
 * A schema's check that an address's postcode is one of its country's: `.superRefine(checkPostcode)` on an object
 * with `postalCode` and `country`. The issue is on `postalCode`, with the admin's text key `locations.errors.postcode`.
 */
export function checkPostcode(address: { postalCode: string, country: string }, ctx: z.RefinementCtx): void {
  if (!isPostcodeOf(address.country, address.postalCode)) {
    ctx.addIssue({ code: 'custom', path: ['postalCode'], message: 'Not a postcode of this country', params: { key: 'locations.errors.postcode' } })
  }
}

/** A postal address in any country, its postcode checked where the country's format is known. */
export const PostalAddress = z.object({
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  postalCode: z.string().trim().min(1).max(20),
  city: z.string().trim().min(1).max(100),
  /** A state, province or county, where the country's addresses name one (US, CA, AU). */
  region: z.string().trim().max(100).optional(),
  country: z.string().refine((code): boolean => isCountry(code), { message: 'Not a country code', params: { key: 'locations.errors.country' } })
}).superRefine(checkPostcode)
export type PostalAddress = z.infer<typeof PostalAddress>

/** The lines with the town and postcode, for the countries that don't write `<postcode> <town>`. */
const TOWN_LINES: Partial<Record<Country, (town: string, postcode: string, region: string) => string[]>> = {
  // The postcode on a line of its own, under the town.
  GB: (town, postcode) => [town, postcode],
  IE: (town, postcode, region) => [town, ...(region ? [region] : []), postcode],
  // Town, region and postcode on one line.
  US: (town, postcode, region) => [`${town}${region ? `, ${region}` : ''} ${postcode}`],
  CA: (town, postcode, region) => [`${town}${region ? ` ${region}` : ''} ${postcode}`],
  AU: (town, postcode, region) => [`${town.toUpperCase()}${region ? ` ${region}` : ''} ${postcode}`],
  LV: (town, postcode) => [`${town}, ${postcode}`]
}

export interface FormattedAddressInput {
  line1: string
  line2?: string | null
  postalCode: string
  city: string
  region?: string | null
  country: string
}

/**
 * An address as its lines, the way its country writes them: the street lines, then the postcode before the town
 * (most of Europe: `1234 AB Amsterdam`) or where its country puts it, then the country's name in `locale`, left out
 * with `country: false`.
 */
export function formatAddress(address: FormattedAddressInput, options: { locale: string, country?: boolean }): string[] {
  const postcode = normalizePostcode(address.country, address.postalCode)
  const townLines = isCountry(address.country) ? TOWN_LINES[address.country] : undefined
  return [
    address.line1,
    ...(address.line2 ? [address.line2] : []),
    ...(townLines ? townLines(address.city, postcode, address.region ?? '') : [`${postcode} ${address.city}`]),
    ...(options.country === false ? [] : [countryName(address.country, options.locale)])
  ]
}
