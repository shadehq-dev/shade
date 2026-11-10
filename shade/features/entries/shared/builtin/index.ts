import type { CollectionAction } from '../define.ts'
import { formsCollection } from './forms.ts'

export { formsCollection }

/**
 * Collections every instance has: the forms of the form builder (decision 0010). Their tables are part of the
 * generated schema like any other. The website's pages, navigation, footer and posts are the website plugin's since
 * decision 0013.
 */
export const builtinCollections = [formsCollection] as const

// Type-level registration of `collections.<slug>.<verb>` for the built-in collections, so
// `can(actor, 'collections.forms.publish')` type-checks and typos do not. Plugins register theirs next to their
// collections. Registered at runtime with `registerCollectionActions`.
declare module '../../../../kernel/actions' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ActionRegistry extends Record<CollectionAction<(typeof builtinCollections)[number]['slug']>, true> {}
}
