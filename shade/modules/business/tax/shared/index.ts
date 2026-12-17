// Tax's front door (decision 0002 point 21.6): browser-safe, for the server, the admin and frontends alike.
export { formatVatRate, netOfGross, rateTenths, vatInGross, vatOnNet } from './vat.ts'
export { chargedRate, EU_VAT_RATES, EU_VAT_RATES_AS_OF, toVatCategory, VAT_CATEGORIES, VAT_KINDS, type VatCategory, type VatKind, type VatRateTable } from './rates.ts'
export { isExport, isReverseCharge, isVatNumberOf, normalizeVatNumber } from './supply.ts'
export { totalVat, vatBreakdown, type VatLine } from './breakdown.ts'
