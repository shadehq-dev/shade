import { listBlocks } from '@shadecms/shade/blocks'
import { builtinCollections, registerCollections, validateCollections, type CollectionConfig } from '@shadecms/shade/collections'
import { ENABLED_PLUGINS } from '@shadecms/shade/plugins/catalog'
import { registerCollectionActions } from '@shadecms/shade/core'

/** Every collection on this instance: the built-in ones plus those of the enabled plugins (decision 0017: no per-client code). */
export function allCollections(): CollectionConfig[] {
  return [...builtinCollections, ...ENABLED_PLUGINS.flatMap(plugin => plugin.collections ?? [])]
}

/**
 * Registers the content model once at startup: collection definitions (for the services) and their
 * `collections.<slug>.<verb>` permissions. Validates it first and throws (refusing to start) on errors.
 */
export function registerContentModel(): void {
  const collections = allCollections()
  validateCollections(collections, { blockTypes: listBlocks().map(block => block.type) })
  registerCollections(collections)
  registerCollectionActions(collections)
}
