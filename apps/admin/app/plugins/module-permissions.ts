import { registerActions, registerCollectionActions } from '@shadecms/shade/core/permissions'
import type { Action } from '@shadecms/shade/schema'
import type { ClientModulePermissions } from '~~/modules/shade-modules'

/**
 * Registers module and collection actions client-side so `useCan()` knows them — the same declarations the
 * API registers at startup.
 */
export default defineNuxtPlugin(() => {
  for (const entry of useRuntimeConfig().public.modulePermissions as ClientModulePermissions[]) {
    // Values come from the manifests at build time; the manifest types already checked them.
    registerActions(entry.module, entry.actions as never[], entry.grants as Record<string, Action[]> as never)
  }
  registerCollectionActions(useCollections().all)
})
