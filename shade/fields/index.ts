// The fields part's front door for other parts (decision 0004): what a field is and the values fields hold.
// Browser-safe: the shared half of the field type registry too; its server half (fields/server.ts) is not in here.
export * from './descriptor'
export * from './values'
export { fieldType, hasTranslatable, isTranslatable } from './shared'
export type { SharedFieldType } from './shared'
export * from './plan'
// A json field's check name, and whether fields hold one (collections only; decision 0005).
export { FIELD_CHECK_NAME, holdsJson, jsonValueType } from './json/shared'
// Links to entries and media inside stored JSON values (json fields, layout, SEO).
export { findEntryLinks, findMediaReferences } from './references'
