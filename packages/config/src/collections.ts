import { builtinCollections, defineContentConfig, type CollectionAction } from '@shadecms/shade/collections'

/**
 * This instance's content model. Browser- and site-safe (no server code): the API, the admin and the site
 * all import it. Add the client's own collections after the built-ins, one file per collection in
 * ./collections/, then run `pnpm db:collections && pnpm db:generate` and review the migration.
 * See docs/collections.md.
 */
const content = defineContentConfig({
  collections: [
    ...builtinCollections
    // e.g. teamMembers, departments — see docs/collections.md for an example definition.
  ]
})

export default content

/** Slugs of every collection on this instance. */
export type CollectionSlug = (typeof content)['collections'][number]['slug']

// Type-level registration of `collections.<slug>.<verb>`, so `can(actor, 'collections.pages.publish')`
// type-checks and typos do not. Registered at runtime with `registerCollectionActions`.
declare module '@shadecms/shade/schema' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ActionRegistry extends Record<CollectionAction<CollectionSlug>, true> {}
}
