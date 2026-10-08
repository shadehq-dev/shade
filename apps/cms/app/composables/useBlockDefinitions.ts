import type { SerializedBlockDefinition } from '@shadecms/shade/blocks'

/**
 * Block definitions from `GET /api/blocks`, loaded once and shared.
 * `byType` gives O(1) lookup for the outline and BlockForm.
 */
export function useBlockDefinitions() {
  const definitions = useState<SerializedBlockDefinition[]>('blocks:definitions', () => [])
  const byType = computed(() => new Map(definitions.value.map(d => [d.type, d])))

  /** Loads definitions unless already loaded. */
  async function load(): Promise<void> {
    if (definitions.value.length) return
    definitions.value = await $fetch<SerializedBlockDefinition[]>('/api/blocks')
  }

  return { definitions, byType, load }
}
