// The fields part's front door for other parts (decision 0004): what a field is and the values fields hold.
// Browser-safe: the shared half of the field type registry too; its server half (fields/server/index.ts) is not in here.
export * from './descriptor.ts'
export * from './values.ts'
export { fieldType, hasTranslatable, isTranslatable } from './shared.ts'
export type { SharedFieldType } from './shared.ts'
export * from './plan.ts'
// A json field's check name, and whether fields hold one (collections only; decision 0005).
export { FIELD_CHECK_NAME, holdsJson, jsonValueType } from './json/shared.ts'
// Links to entries and media inside stored JSON values (json fields, layout, SEO).
export { findEntryLinks, findMediaReferences } from './references.ts'
// Money in euros kept as cents (UI review 5e): how the admin shows and takes it.
export { formatMoney, toCents, toEuros } from './money/shared.ts'
export { NUMERIC_PRECISION } from './number/shared.ts'
// The non-empty lines of a `lines` textarea (entries translate them line by line).
export { linesOf } from './textarea/shared.ts'
