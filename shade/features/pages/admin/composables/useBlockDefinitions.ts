import { getBlock, registerBlock, type BlockDefinition, type SerializedBlockDefinition } from '../../../../blocks'

/**
 * Block definitions from `GET /api/blocks`, loaded once and shared.
 * `byType` gives O(1) lookup for the outline and BlockForm.
 *
 * Types the browser does not know yet (plugin blocks) are registered too, so the tree operations can apply their
 * nesting rules here like the server does (they only read `label` and `nesting`).
 */
export function useBlockDefinitions() {
  const definitions = useState<SerializedBlockDefinition[]>('blocks:definitions', () => [])
  const byType = computed(() => new Map(definitions.value.map(d => [d.type, d])))

  /** Loads definitions unless already loaded. */
  async function load(): Promise<void> {
    if (definitions.value.length) return
    const loaded = await $fetch<SerializedBlockDefinition[]>('/api/blocks')
    for (const definition of loaded) {
      if (!getBlock(definition.type)) registerBlock(definition as unknown as BlockDefinition)
    }
    definitions.value = loaded
  }

  return { definitions, byType, load }
}
