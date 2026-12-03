import { builtinCollections, type CollectionConfig } from '@shadestack/core/collections'
import { MODULE_PERMISSIONS, registerCollectionActions } from '@shadestack/core/module-permissions'
import { registerActions, registerModulePermissions } from '@shadestack/core/permissions'
import type { Action } from '@shadestack/core/schema'
import type { ClientPluginCollections, ClientPluginPermissions } from '~~/modules/shade-plugins'

/**
 * Registers the modules', plugins' and collections' actions client-side so `useCan()` knows them — the same
 * declarations the API registers at startup, the modules' first.
 */
export default defineNuxtPlugin(() => {
  registerModulePermissions(MODULE_PERMISSIONS)
  for (const entry of useRuntimeConfig().public.pluginPermissions as ClientPluginPermissions[]) {
    // Values come from the manifests at build time; the manifest types already checked them.
    registerActions(entry.plugin, entry.actions as never, entry.grants as Record<string, Action[]> as never)
  }
  // A plugin's collections' actions are the plugin's, so `useCan` refuses them while it is off, as the API does.
  const pluginCollections = useRuntimeConfig().public.pluginCollections as ClientPluginCollections[]
  registerCollectionActions([...builtinCollections, ...pluginCollections.flatMap(entry => (entry.collections as CollectionConfig[]).map(collection => ({ ...collection, plugin: entry.plugin })))])
  // Their translations of their definitions' texts and error messages (utils/plugin-texts.ts).
  const texts = useRuntimeConfig().public.pluginTexts as { labels: Record<string, Record<string, string>>, errors: Record<string, Record<string, string>> }
  addPluginTexts('labels', texts.labels)
  addPluginTexts('errors', texts.errors)
})
