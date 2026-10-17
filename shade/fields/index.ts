// The fields part's front door for other parts (decision 0048): what a field is and the values fields hold.
// Browser-safe: the shared half of the field type registry too; its server half (fields/server.ts) is not in here.
export * from './descriptor'
export * from './values'
export { fieldType, hasTranslatable, isTranslatable } from './shared'
export type { SharedFieldType } from './shared'
