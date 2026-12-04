import { builtinCollections, type CollectionConfig } from '@shadestack/core/collections'
import { MODULE_PERMISSIONS, registerCollectionActions } from '@shadestack/core/module-permissions'
import { registerActions, registerModulePermissions } from '@shadestack/core/permissions'
import type { Action } from '@shadestack/core/schema'
import type { ClientModuleCollections, ClientModulePermissions } from '~~/modules/shade-installed-modules'

/**
 * Registers the modules', modules' and collections' actions client-side so `useCan()` knows them — the same
 * declarations the API registers at startup, the modules' first.
 */
export default defineNuxtPlugin(() => {
  registerModulePermissions(MODULE_PERMISSIONS)
  for (const entry of useRuntimeConfig().public.modulePermissions as ClientModulePermissions[]) {
    // Values come from the manifests at build time; the manifest types already checked them.
    registerActions(entry.plugin, entry.actions as never, entry.grants as Record<string, Action[]> as never)
  }
  // A module's collections' actions are the module's, so `useCan` refuses them while it is off, as the API does.
  const moduleCollections = useRuntimeConfig().public.moduleCollections as ClientModuleCollections[]
  registerCollectionActions([...builtinCollections, ...moduleCollections.flatMap(entry => (entry.collections as CollectionConfig[]).map(collection => ({ ...collection, plugin: entry.plugin })))])
  // Their translations of their definitions' texts and error messages (utils/module-texts.ts).
  const texts = useRuntimeConfig().public.moduleTexts as { labels: Record<string, Record<string, string>>, errors: Record<string, Record<string, string>> }
  addModuleTexts('labels', texts.labels)
  addModuleTexts('errors', texts.errors)
})
