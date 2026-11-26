// Locations' front door for other parts' browser-safe code (decision 0003, decision 0002 point 21.3).
export { COUNTRIES, countryName, EU_COUNTRIES, isCountry, isEuCountry, type Country, type EuCountry } from './countries.ts'
export { checkPostcode, formatAddress, isPostcodeOf, normalizePostcode, PostalAddress, type FormattedAddressInput } from './addresses.ts'
export { Location, LocationInput, UpdateLocationInput } from './locations.ts'
export { customerCountry, EVIDENCE_KINDS, type EvidenceKind, type EvidenceVerdict, type LocationEvidence } from './evidence.ts'
