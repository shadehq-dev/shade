import { definePlugin } from '@shadestack/plugin-sdk/server'
import { probeAddresses, probeItemPaths } from './server/addresses.ts'
import { cardCheck } from './server/cards.ts'
import { contentCheck } from './server/content.ts'
import { collectionTables } from './server/collections.generated.sql.ts'
import { PAGES, POSTS, probeCollections } from './shared/collections.ts'

/**
 * A fixture of core's tests (decision 0012): collections with a slug, a singleton and item pages, and json fields with
 * its own checks (decision 0008), with tables of their own, for the content tests now that the built-in collections are forms only (`testing.ts` loads it). No
 * instance ever has it.
 */
export default definePlugin({
  name: 'entry-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: collections for core\'s content tests.',
  // What it may do (decision 0011): what its parts need, declared.
  capabilities: { sharedCollections: {} },
  db: {
    tables: {},
    migrationsFolder: 'migrations',
    collectionTables
  },
  collections: probeCollections,
  // For the SDK's tests: plugins that require it act on its pages and posts (decision 0012).
  shares: { collections: [PAGES, POSTS] },
  paths: { addresses: probeAddresses, itemPaths: probeItemPaths },
  fieldChecks: { card: cardCheck, content: contentCheck }
})
