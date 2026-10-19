// The fields part's front door for other parts (decision 0048): what a field is and the values fields hold.
// Browser-safe: the shared half of the field type registry too; its server half (fields/server.ts) is not in here.
export * from './descriptor'
export * from './values'
export { fieldType, hasTranslatable, isTranslatable } from './shared'
export type { SharedFieldType } from './shared'
export * from './plan'
// A blocks field's value, and how its server half finds a block type's fields (decision 0052).
export * from './blocks/tree'
export * from './blocks/nodes'
export { setBlockFields } from './blocks/catalog'
