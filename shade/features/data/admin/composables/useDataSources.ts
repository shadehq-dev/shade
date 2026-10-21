import type { DataSourceInfo } from '../../shared/sources'

/**
 * Data sources for data blocks (decision 0005), from `GET /api/data-sources`: their settings forms and item
 * fields. Loaded once and shared; `byName` for lookups. Names, descriptions and field labels come in the admin's
 * language (`useLabel`, known issue 3.3).
 */
export function useDataSources() {
  const loaded = useState<DataSourceInfo[] | null>('data-sources', () => null)
  const label = useLabel()
  const labelled = useLabelledField()
  const sources = computed<DataSourceInfo[] | null>(() => loaded.value?.map(source => ({
    ...source,
    label: label(source.label),
    ...(source.description ? { description: label(source.description) } : {}),
    parameters: source.parameters.map(field => labelled(field)),
    item: source.item.map(field => labelled(field))
  })) ?? null)
  const byName = computed(() => new Map((sources.value ?? []).map(source => [source.name, source])))

  async function load(force = false): Promise<void> {
    if (loaded.value && !force) return
    loaded.value = await $fetch<DataSourceInfo[]>('/api/data-sources')
  }

  return { sources, byName, load }
}
