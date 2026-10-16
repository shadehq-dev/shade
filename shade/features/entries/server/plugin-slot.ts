import { registerPluginSlot } from '../../../platform/plugins/slots'
import type { CollectionConfig } from '../shared'
import { registerCollectionTables } from './model'
import { registerPublishCheck, type PublishCheck } from './publish-checks'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Content types the plugin adds (e.g. products for commerce). Slugs must start with `<name>-`. They get
     * generated tables, versions, permissions and admin screens like any collection; transactional records
     * (orders, submissions) belong in `db.tables` instead. Their tables are `db.collectionTables`.
     */
    collections?: CollectionConfig[]
    /**
     * Checks before an entry of one of the plugin's collections is published, by collection slug: rules across
     * entries (the shop: a SKU belongs to one product). Issues refuse the publish with VALIDATION.
     */
    publishChecks?: Record<string, PublishCheck>
  }
}

// The collections themselves are registered with the content model at API startup (apps/api/src/bootstrap/content.ts).
registerPluginSlot({
  key: 'collections',
  validate: (plugin, problems) => {
    for (const collection of plugin.collections ?? []) {
      if (!collection.slug.startsWith(`${plugin.name}-`)) problems.push(`collection "${collection.slug}" must start with "${plugin.name}-"`)
      if (!plugin.db?.collectionTables?.[collection.slug]) problems.push(`collection "${collection.slug}" has no tables: run shade-plugin collections and its db:generate, and declare db.collectionTables`)
    }
  },
  register: (plugin) => {
    if (plugin.db?.collectionTables) registerCollectionTables(plugin.db.collectionTables)
  }
})

registerPluginSlot({
  key: 'publishChecks',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const collection of Object.keys(plugin.publishChecks ?? {})) {
      if (!own.has(collection)) problems.push(`publish check on "${collection}" must be on one of the plugin's own collections`)
    }
  },
  register: (plugin) => {
    for (const [collection, check] of Object.entries(plugin.publishChecks ?? {})) registerPublishCheck(collection, check)
  }
})
