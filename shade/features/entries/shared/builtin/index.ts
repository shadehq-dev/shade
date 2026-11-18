import type { CollectionConfig } from '../define.ts'

/**
 * Collections every instance has: none. The forms moved to the forms plugin (decision 0049 point 3), so core
 * defines no content of its own; plugins bring their collections. The list stays as the one place the content model,
 * the table generator and the tests read the built-in collections from.
 */
export const builtinCollections: readonly CollectionConfig[] = []
