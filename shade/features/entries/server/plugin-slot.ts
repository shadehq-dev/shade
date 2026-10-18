import { namespaceProblem, repeatProblems } from '../../../platform/plugins/names'
import { registerPluginSlot } from '../../../platform/plugins/slots'
import type { ShadePlugin } from '../../../platform/plugins/define'
import type { CollectionConfig } from '../shared'
import { contentModelProblems, registerContentModel } from './content-model'
import { registerCollectionTables, unregisterCollectionTables } from './model'
import { registerPublishCheck, unregisterPublishChecks, type PublishCheck } from './publish-checks'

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

/** The collections whose tables and checks were registered through plugins, so a new load can forget them. */
let tables: string[] = []
let checked: string[] = []

registerPluginSlot({
  key: 'collections',
  validate: (plugin, problems) => {
    for (const collection of plugin.collections ?? []) {
      const problem = namespaceProblem(plugin.name, 'collection', collection.slug, 'dash')
      if (problem) problems.push(problem)
      if (!plugin.db?.collectionTables?.[collection.slug]) problems.push(`collection "${collection.slug}" has no tables: run shade-plugin collections and its db:generate, and declare db.collectionTables`)
    }
    problems.push(...repeatProblems('collection', (plugin.collections ?? []).map(collection => collection.slug)))
    // Tables only for the plugin's own collections: registering another's would throw halfway through a load.
    for (const slug of Object.keys(plugin.db?.collectionTables ?? {})) {
      const problem = namespaceProblem(plugin.name, 'collection table', slug, 'dash')
      if (problem) problems.push(problem)
    }
  },
  // The content model as a whole: built-in and plugins' collections that refer to each other and to blocks. And a
  // plugin's own actor (decision 0055) may be granted core's collections and its own, never another plugin's.
  validateAll: (plugins, problems) => {
    problems.push(...contentModelProblems(plugins))
    problems.push(...foreignCollectionUses(plugins))
  },
  reset: () => {
    unregisterCollectionTables(tables)
    tables = []
  },
  register: (plugin) => {
    if (!plugin.db?.collectionTables) return
    registerCollectionTables(plugin.db.collectionTables)
    tables.push(...Object.keys(plugin.db.collectionTables))
  },
  // Registered once every plugin's blocks and tables are: the collections and their permissions.
  finish: plugins => registerContentModel(plugins)
})

registerPluginSlot({
  key: 'publishChecks',
  validate: (plugin, problems) => {
    const own = new Set((plugin.collections ?? []).map(collection => collection.slug))
    for (const collection of Object.keys(plugin.publishChecks ?? {})) {
      if (!own.has(collection)) problems.push(`publish check on "${collection}" must be on one of the plugin's own collections`)
    }
  },
  reset: () => {
    for (const collection of checked) unregisterPublishChecks(collection)
    checked = []
  },
  register: (plugin) => {
    for (const [collection, check] of Object.entries(plugin.publishChecks ?? {})) {
      registerPublishCheck(collection, check)
      checked.push(collection)
    }
  }
})

/**
 * `uses` that name another plugin's collection (decision 0055): a plugin's own actor may act on core's collections
 * and on its own, never on another plugin's: that data is the other plugin's to offer through its own services.
 */
function foreignCollectionUses(plugins: readonly ShadePlugin[]): string[] {
  const owners = new Map(plugins.flatMap(plugin => (plugin.collections ?? []).map(collection => [collection.slug, plugin.name] as const)))
  return plugins.flatMap(plugin => (Array.isArray(plugin.uses) ? plugin.uses as readonly string[] : []).flatMap((action) => {
    const owner = owners.get(/^collections\.([^.]+)\./.exec(action)?.[1] ?? '')
    return owner && owner !== plugin.name ? [`Plugin "${plugin.name}": "${action}" in uses is a collection of the ${owner} plugin; a plugin may only be granted core's collections and its own`] : []
  }))
}
