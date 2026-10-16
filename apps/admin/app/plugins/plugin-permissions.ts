import { registerActions, registerCollectionActions } from '@shadecms/shade/core/permissions'
import type { Action } from '@shadecms/shade/schema'
import type { ClientPluginPermissions } from '~~/modules/shade-plugins'

/**
 * Registers plugin and collection actions client-side so `useCan()` knows them — the same declarations the
 * API registers at startup.
 */
export default defineNuxtPlugin(() => {
  for (const entry of useRuntimeConfig().public.pluginPermissions as ClientPluginPermissions[]) {
    // Values come from the manifests at build time; the manifest types already checked them.
    registerActions(entry.plugin, entry.actions as never[], entry.grants as Record<string, Action[]> as never)
  }
  registerCollectionActions(useCollections().all)
  // Their translations of their definitions' texts and error messages (utils/plugin-texts.ts).
  const texts = useRuntimeConfig().public.pluginTexts as { labels: Record<string, Record<string, string>>, errors: Record<string, Record<string, string>> }
  addPluginTexts('labels', texts.labels)
  addPluginTexts('errors', texts.errors)
})
