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
})
