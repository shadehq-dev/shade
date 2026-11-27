/*
 * `@shadestack/core/collections`: exactly the names something outside core imports through this entry point (step 4 of
 * the inventory refactor, batch C6): the admin's collection list, the API's generator and the docs' examples. Core's own
 * files reach the rest by path (`features/entries/shared/index.ts`). A new import from outside core adds its line here.
 */
export { type CollectionConfig, defineCollection, NAV_SECTIONS, type NavSection } from '../features/entries/shared/define.ts'
export { type EntryData } from '../features/entries/shared/infer.ts'
export { builtinCollections } from '../features/entries/shared/builtin/index.ts'
export { validateCollections } from '../features/entries/shared/registry.ts'
