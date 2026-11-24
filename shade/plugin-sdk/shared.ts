/*
 * The plugin SDK, browser-safe part (`@shadestack/plugin-sdk/shared`, decision 0009): what a plugin's `shared/` and
 * `admin/` parts may use from core. Types and input schemas only; the server part re-exports all of it.
 */
// What a plugin's entry panels and settings sections get (decision 0009).
export type { PluginContactPanelProps, PluginOrganisationPanelProps, PluginPanelProps, PluginSettingsProps } from '../features/plugin-manager/shared/admin-parts.ts'
// What an entry action or chip gets (E4 point 3; experimental).
export type { PluginEntrySlotProps } from '../features/plugin-manager/shared/admin-parts.ts'
// Whether a plugin is trusted or untrusted (decision 0007); a plugin asks about what it may do through `hasCapability`.
export type { PluginTrustLevel } from '../kernel/plugins/trust.ts'
export { Id, ListQuery, Timestamp, type Paginated } from '../kernel/common.ts'
export { ConsentText, GivenConsent } from '../features/consent/shared/consent.ts'
// Spam checks for public routes (batch C7; experimental): the honeypot and fill-time fields, the check and the route's rate limit.
export { isSpam, SPAM_CHECK_RATE_LIMIT, SpamCheckFields } from '../kernel/spam.ts'
export type { DataItem, ItemField } from '../features/data/shared/sources.ts'
export { defineCollection, type CollectionAction } from '../features/entries/shared/index.ts'
export { ImageValue, RichTextValue } from '../fields/index.ts'
// The content API's own shapes (decision 0013; a site's pages, header and footer are the website plugin's, typed in
// `@shadestack/render` and the plugin), and preview links: a plugin that keeps a website adds to the site data.
export { PublishedMedia, PublishedPageSummary, PublishedSiteData } from '../features/content-delivery/shared/index.ts'
// A build hook's calls, from core's one delivery log of build hooks (decision 0017; experimental).
export { BuildHookDelivery, BuildHookStatus, BuildReportStatus, ReportBuildHookInput } from '../features/content-delivery/shared/index.ts'
export { PreviewLink, PreviewTokenPayload } from '../features/preview/shared/index.ts'
export { settingsIn, type SiteSettings } from '../features/settings/shared/settings.ts'
export type { DataSourceInfo } from '../features/data/shared/sources.ts'
export { RedirectPath, RedirectTarget } from '../features/paths/shared/index.ts'
export { getCollection, LinkValue, toTranslation, type CollectionConfig } from '../features/entries/shared/index.ts'
// A plugin's settings' values, by kind (`getPluginSettings<InferSettings<typeof SETTINGS_FIELDS>>(ctx, name)`), and
// what a field is (`const SETTINGS_FIELDS = [...] as const satisfies readonly FieldDescriptor[]`), and a json field's typed value
// (`valueType: jsonValueType<Layout>('Layout', '../shared/layout')`).
export type { InferSettings } from '../features/entries/shared/infer.ts'
export { isTranslatable, jsonValueType, type FieldDescriptor, type JsonValueType } from '../fields/index.ts'
export { Slug, slugify } from '../kernel/common.ts'
// Languages for what visitors read (batches ES3 and ES2, experimental): a tag's primary code (`en-GB` → `en`), which
// available language fits the one asked for, and a time from start to end written in a language.
export { formatDateRange, formattingLocale, pickLanguage, primaryLanguage, type DateRangeOptions } from '../kernel/languages.ts'
// A call's contract between plugins (decision 0053 point 3, D8; experimental), for an offering plugin's browser-safe entry.
export type { PluginCallContract, PluginCallSpec } from '../kernel/plugins/calls.ts'
// Time rules (decision 0055 point 7.4), browser-safe and experimental: the rules, and when they say open.
export { appliesOn, closedRules, isOpen, MAX_INTERVAL_DAYS, OpeningPeriod, openIntervals, periodsOn, RECURRENCES, TimeException, TimeRules, withoutPast, type OpenInterval, type Recurrence, type TimeRulesInput } from '../business/time-rules/shared/index.ts'
/** The permission names. A plugin adds its own: `declare module '@shadestack/plugin-sdk/shared' { interface ActionRegistry { 'my-plugin.read': true } }`. */export type { ActionRegistry } from '../kernel/actions.ts'
// Money (decision 0018 point 9; experimental): minor units, an ISO 4217 currency, half-up rounding, allocation, writing and reading.
export {
  addMoney, allocateMoney, compareMoney, currencyDigits, formatMoney, isMoney, isZeroMoney, money, multiplyMoney, negateMoney,
  parseMoney, scaleMoney, subtractMoney, sumMoney, type AllocateOptions, type Money, type Rounding
} from '../business/money/shared/index.ts'
// Locations (decision 0055 point 7.3; experimental until a second, different plugin uses them): countries with their EU
// membership, postal addresses with their postcode checks, and an address written its country's way.
export {
  checkPostcode, COUNTRIES, countryName, EU_COUNTRIES, formatAddress, isCountry, isEuCountry, isPostcodeOf, Location, normalizePostcode,
  PostalAddress, type Country, type EuCountry, type FormattedAddressInput
} from '../business/locations/shared/index.ts'
// Where a customer of digital services is (decision 0055 points 7.3 and 7.6; experimental, its first account the first digital
// sale): two pieces of evidence of different kinds that agree, such as the billing address and `countryOfIp`.
export { customerCountry, EVIDENCE_KINDS, type EvidenceKind, type EvidenceVerdict, type LocationEvidence } from '../business/locations/shared/index.ts'
// Tax (decision 0055 point 7.6; experimental until a second, different plugin uses it): VAT categories and the dated rates of
// the EU's 27, the VAT in an amount, VAT numbers, reverse charge, exports and the VAT per rate.
export {
  chargedRate, EU_VAT_RATES, EU_VAT_RATES_AS_OF, formatVatRate, isExport, isReverseCharge, isVatNumberOf, netOfGross, normalizeVatNumber,
  rateTenths, toVatCategory, totalVat, VAT_CATEGORIES, VAT_KINDS, vatBreakdown, vatInGross, vatOnNet, type VatCategory, type VatKind,
  type VatLine, type VatRateTable
} from '../business/tax/shared/index.ts'
export { VAT_NUMBER_CHECKS, type VatNumberCheck, type VatNumberCheckedBy } from '../business/tax/shared/settings.ts'
// Terms acceptance (decision 0055 point 7.11; experimental): the accepted text checked against the offered ones, and the
// EU's 14-day right of withdrawal with its exceptions.
export { acceptedText, WITHDRAWAL_KINDS, withdrawalRight, withdrawalUntil, type OfferedTerms, type WithdrawalKind, type WithdrawalRight } from '../business/terms/shared/index.ts'
