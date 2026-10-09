import type { DataSourceInfo } from '../../shared/sources'

/**
 * Data sources for data blocks (decision 0013), from `GET /api/data-sources`: their settings forms and item
 * fields. Loaded once and shared; `byName` for lookups.
 */
export function useDataSources() {
  const sources = useState<DataSourceInfo[] | null>('data-sources', () => null)
  const byName = computed(() => new Map((sources.value ?? []).map(source => [source.name, source])))

  async function load(force = false): Promise<void> {
    if (sources.value && !force) return
    sources.value = await $fetch<DataSourceInfo[]>('/api/data-sources')
  }

  return { sources, byName, load }
}
