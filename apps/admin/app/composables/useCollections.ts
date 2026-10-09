import type { CollectionConfig } from '@shadecms/shade/collections'
import content from '@shadecms/config/collections'

/**
 * Every collection on this instance: the content model (imported directly — it is browser-safe) plus
 * collections contributed by modules (serialized at build time by modules/shade-modules.ts).
 */
export function useCollections() {
  const moduleCollections = useRuntimeConfig().public.moduleCollections as CollectionConfig[]
  const all: CollectionConfig[] = [...content.collections, ...moduleCollections]
  const bySlug = new Map(all.map(collection => [collection.slug, collection]))

  /** Collections shown in the generic navigation, grouped by `admin.group` (ungrouped ones under "Collections"). */
  const groups = (() => {
    const map = new Map<string, CollectionConfig[]>()
    const ungrouped = useNuxtApp().$i18n.t('app.nav.collections')
    for (const collection of all) {
      if (collection.admin?.hidden) continue
      const group = collection.admin?.group ?? ungrouped
      map.set(group, [...(map.get(group) ?? []), collection])
    }
    return [...map].map(([label, collections]) => ({ label, collections }))
  })()

  return { all, bySlug, groups }
}
