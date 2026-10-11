import type { CollectionAction } from '../define'
import { footerCollection, navigationCollection } from './layout'
import { pagesCollection } from './pages'
import { formsCollection } from './forms'
import { postsCollection } from './posts'

export { footerCollection, formsCollection, navigationCollection, pagesCollection, postsCollection }

/** Collections every instance has. Their tables are part of the generated schema like any other. */
export const builtinCollections = [pagesCollection, navigationCollection, footerCollection, postsCollection, formsCollection] as const

// Type-level registration of `collections.<slug>.<verb>` for the built-in collections, so
// `can(actor, 'collections.pages.publish')` type-checks and typos do not. Plugins register theirs next to their
// collections. Registered at runtime with `registerCollectionActions`.
declare module '../../../../platform/actions' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ActionRegistry extends Record<CollectionAction<(typeof builtinCollections)[number]['slug']>, true> {}
}
