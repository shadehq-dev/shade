import { builtinCollections, type CollectionConfig } from '@shadecms/shade/collections'

/**
 * Every collection on this instance: the built-in ones (imported directly — they are browser-safe) plus
 * those of the enabled plugins (serialized at build time by modules/shade-plugins.ts).
 */
export function useCollections() {
  const pluginCollections = useRuntimeConfig().public.pluginCollections as CollectionConfig[]
  const all: CollectionConfig[] = [...builtinCollections, ...pluginCollections]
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
