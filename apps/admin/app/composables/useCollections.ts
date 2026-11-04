import { builtinCollections, type CollectionConfig } from '@shadestack/core/collections'

/**
 * Every collection on this instance: the built-in ones (imported directly — they are browser-safe) plus the plugins'
 * (usePluginContributions: a server package's replace a development plugin's of the same name). Those of plugins that
 * are off are refused by `useCan`.
 */
export function useCollections() {
  const pluginCollections = usePluginContributions().collections.value
  // Names, groups and field labels in the admin's language (known issue 3.3). Call it where the language may change
  // (a computed value), and it follows.
  const label = useLabel()
  const labelled = useLabelledField()
  const all: CollectionConfig[] = [...builtinCollections, ...pluginCollections].map(collection => ({
    ...collection,
    labels: { singular: label(collection.labels.singular), plural: label(collection.labels.plural) },
    ...(collection.admin?.group ? { admin: { ...collection.admin, group: label(collection.admin.group) } } : {}),
    fields: collection.fields.map(field => labelled(field))
  }) as CollectionConfig)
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
