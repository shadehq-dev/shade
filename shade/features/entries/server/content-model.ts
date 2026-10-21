import { listBlocks } from '../../../blocks'
import { listActions, registerCollectionActions, unregisterActions } from '../../../platform/permissions'
import type { ShadePlugin } from '../../../platform/plugins/define'
import { builtinCollections, clearCollections, registerCollections, validateCollections, type CollectionConfig } from '../shared'

/*
 * The content model: the built-in collections and those of the installed plugins (decision 0007), registered as a
 * whole by the plugin loader once every plugin's blocks and tables are (cleanup step 6), with their
 * `collections.<slug>.<verb>` permissions.
 */

/** Every collection: the built-in ones, then the plugins'. */
export function contentModel(plugins: readonly ShadePlugin[] = []): CollectionConfig[] {
  return [...builtinCollections, ...plugins.flatMap(plugin => plugin.collections ?? [])]
}

/**
 * What is wrong with the content model as a whole (relations and blocks fields name collections and block types
 * that exist), before anything registers. The plugins' blocks count, though they are not registered yet.
 */
export function contentModelProblems(plugins: readonly ShadePlugin[] = []): string[] {
  const blockTypes = [...listBlocks().map(block => block.type), ...plugins.flatMap(plugin => (plugin.blocks?.definitions ?? []).map(block => block.type))]
  try {
    validateCollections(contentModel(plugins), { blockTypes })
    return []
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

/** Registers the content model and its permissions, in place of an earlier one. Throws when it does not check out. */
export function registerContentModel(plugins: readonly ShadePlugin[] = []): void {
  const collections = contentModel(plugins)
  validateCollections(collections, { blockTypes: listBlocks().map(block => block.type) })
  clearCollections()
  // The content model replaces an earlier one: its collections' actions go first (the admin adds packages' later).
  unregisterActions(listActions().filter(action => action.startsWith('collections.')))
  registerCollections(collections)
  registerCollectionActions(collections)
}
