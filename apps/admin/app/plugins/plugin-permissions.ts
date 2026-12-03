import { MODULE_PERMISSIONS } from '@shadestack/core/module-permissions'
import { registerActions, registerCollectionActions, registerModulePermissions } from '@shadestack/core/permissions'
import type { Action } from '@shadestack/core/schema'
import type { ClientPluginPermissions } from '~~/modules/shade-plugins'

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
  registerCollectionActions(useCollections().all)
  // Their translations of their definitions' texts and error messages (utils/plugin-texts.ts).
  const texts = useRuntimeConfig().public.pluginTexts as { labels: Record<string, Record<string, string>>, errors: Record<string, Record<string, string>> }
  addPluginTexts('labels', texts.labels)
  addPluginTexts('errors', texts.errors)
})
