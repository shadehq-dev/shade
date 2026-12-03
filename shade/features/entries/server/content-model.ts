import { listActions, unregisterActions } from '../../../kernel/permissions.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { setCollectionOwners } from '../../../kernel/plugins/switch.ts'
import { builtinCollections, clearCollections, registerCollectionActions, registerCollections, validateCollections, type CollectionConfig } from '../shared/index.ts'

/*
 * The content model: the built-in collections and those of the installed plugins (decision 0011), registered as a
 * whole by the plugin loader once every plugin's tables are (cleanup step 6), with their
 * `collections.<slug>.<verb>` permissions.
 */

/** Every collection: the built-in ones, then the plugins'. */
export function contentModel(plugins: readonly ShadePlugin[] = []): CollectionConfig[] {
  return [...builtinCollections, ...plugins.flatMap(plugin => plugin.collections ?? [])]
}

/** What is wrong with the content model as a whole (relations name collections that exist), before anything registers. */
export function contentModelProblems(plugins: readonly ShadePlugin[] = []): string[] {
  try {
    validateCollections(contentModel(plugins))
    return []
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

/** Registers the content model and its permissions, in place of an earlier one. Throws when it does not check out. */
export function registerContentModel(plugins: readonly ShadePlugin[] = []): void {
  const collections = contentModel(plugins)
  validateCollections(collections)
  clearCollections()
  // The content model replaces an earlier one: its collections' actions go first (the admin adds packages' later).
  unregisterActions(listActions().filter(action => action.startsWith('collections.')))
  registerCollections(collections)
  // A plugin's collections are the plugin's, whatever a collection says: their actions are refused (`ownerOf`) and
  // their data sources and paths hidden (`isAvailable`) while it is off, by the same record.
  const declared = plugins.flatMap(plugin => (plugin.collections ?? []).map(collection => ({ ...collection, plugin: plugin.name })))
  setCollectionOwners(declared.map(collection => [collection.slug, collection.plugin] as const))
  registerCollectionActions([...builtinCollections, ...declared])
}
