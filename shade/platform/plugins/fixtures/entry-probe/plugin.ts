import { definePlugin } from '@shadestack/plugin-sdk/server'
import { probeAddresses, probeItemPaths } from './server/addresses'
import { collectionTables } from './server/collections.generated.sql'
import { PAGES, POSTS, probeCollections } from './shared/collections'

/**
 * A fixture of core's tests (decision 0059): collections with blocks, a slug, a singleton and item pages, with tables
 * of their own, for the content tests now that the built-in collections are forms only (`testing.ts` loads it). No
 * instance ever has it.
 */
export default definePlugin({
  name: 'entry-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: collections for core\'s content tests.',
  db: {
    tables: {},
    migrationsFolder: 'migrations',
    collectionTables
  },
  collections: probeCollections,
  // For the SDK's tests: plugins that require it act on its pages and posts (decision 0057).
  shares: { collections: [PAGES, POSTS] },
  paths: { addresses: probeAddresses, itemPaths: probeItemPaths }
})
