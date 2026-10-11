import { listBlocks } from '@shadecms/shade/blocks'
import { registerCollections, validateCollections, type CollectionConfig } from '@shadecms/shade/collections'
import content from '@shadecms/config/collections'
import shadeModules from '@shadecms/config/modules'
import { registerCollectionActions } from '@shadecms/shade/core'

/** Every collection on this instance: the content model plus collections contributed by enabled modules. */
export function allCollections(): CollectionConfig[] {
  return [...content.collections, ...shadeModules.modules.flatMap(module => module.collections ?? [])]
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
