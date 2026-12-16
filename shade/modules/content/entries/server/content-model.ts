import { listActions, unregisterActions } from '../../../../kernel/permissions.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import { setCollectionOwners } from '../../../../kernel/modules/switch.ts'
import { builtinCollections, clearCollections, registerCollectionActions, registerCollections, validateCollections, type CollectionConfig } from '../shared/index.ts'

/*
 * The content model: the built-in collections and those of the installed modules (decision 0011), registered as a
 * whole by the module loader once every module's tables are (cleanup step 6), with their
 * `collections.<slug>.<verb>` permissions.
 */

/** Every collection: the built-in ones, then the modules'. */
export function contentModel(plugins: readonly ShadeModule[] = []): CollectionConfig[] {
  return [...builtinCollections, ...plugins.flatMap(plugin => plugin.collections ?? [])]
}

/** What is wrong with the content model as a whole (relations name collections that exist), before anything registers. */
export function contentModelProblems(plugins: readonly ShadeModule[] = []): string[] {
  try {
    validateCollections(contentModel(plugins))
    return []
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

/** Registers the content model and its permissions, in place of an earlier one. Throws when it does not check out. */
export function registerContentModel(plugins: readonly ShadeModule[] = []): void {
  const collections = contentModel(plugins)
  validateCollections(collections)
  clearCollections()
  // The content model replaces an earlier one: its collections' actions go first (the admin adds packages' later).
  unregisterActions(listActions().filter(action => action.startsWith('collections.')))
  registerCollections(collections)
  // A module's collections are the module's, whatever a collection says: their actions are refused (`ownerOf`) and
  // their data sources and paths hidden (`isAvailable`) while it is off, by the same record.
  const declared = plugins.flatMap(plugin => (plugin.collections ?? []).map(collection => ({ ...collection, plugin: plugin.name })))
  setCollectionOwners(declared.map(collection => [collection.slug, collection.plugin] as const))
  registerCollectionActions([...builtinCollections, ...declared])
}
