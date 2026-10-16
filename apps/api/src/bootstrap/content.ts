import { listBlocks } from '@shadecms/shade/blocks'
import { builtinCollections, registerCollections, validateCollections, type CollectionConfig } from '@shadecms/shade/collections'
import { registerCollectionActions } from '@shadecms/shade/core'
import { catalogPlugins } from '@shadecms/shade/plugins'

/**
 * Every collection on this instance: the built-in ones plus those of the loaded plugins (decision 0044: their tables
 * come with each plugin, registered by the loader).
 */
export function allCollections(plugins = catalogPlugins()): CollectionConfig[] {
  return [...builtinCollections, ...plugins.flatMap(plugin => plugin.collections ?? [])]
}

/**
 * Registers the content model once at startup, after the plugins loaded: collection definitions (for the services)
 * and their `collections.<slug>.<verb>` permissions. Validates it first and throws (refusing to start) on errors.
 */
export function registerContentModel(): void {
  const collections = allCollections()
  validateCollections(collections, { blockTypes: listBlocks().map(block => block.type) })
  registerCollections(collections)
  registerCollectionActions(collections)
}
