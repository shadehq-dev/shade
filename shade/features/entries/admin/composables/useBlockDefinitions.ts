import { getBlock, registerBlock, type BlockDefinition, type SerializedBlockDefinition } from '../../../../blocks'

/**
 * Block definitions from `GET /api/blocks`, loaded once and shared.
 * `byType` gives O(1) lookup for the outline and BlockForm.
 * Names, descriptions, variants and field labels come in the admin's language (`useLabel`, known issue 3.3).
 *
 * Types the browser does not know yet (plugin blocks) are registered too, so the tree operations can apply their
 * nesting rules here like the server does (they only read `label` and `nesting`).
 */
export function useBlockDefinitions() {
  const loaded = useState<SerializedBlockDefinition[]>('blocks:definitions', () => [])
  const label = useLabel()
  const definitions = computed<SerializedBlockDefinition[]>(() => loaded.value.map(definition => ({
    ...definition,
    label: label(definition.label),
    ...(definition.description ? { description: label(definition.description) } : {}),
    variants: definition.variants.map(variant => ({ ...variant, label: label(variant.label) })),
    fields: definition.fields.map(field => ({ ...field, label: label(field.label) }))
  })))
  const byType = computed(() => new Map(definitions.value.map(d => [d.type, d])))

  /** Loads definitions unless already loaded. */
  async function load(): Promise<void> {
    if (loaded.value.length) return
    const fetched = await $fetch<SerializedBlockDefinition[]>('/api/blocks')
    for (const definition of fetched) {
      if (!getBlock(definition.type)) registerBlock(definition as unknown as BlockDefinition)
    }
    loaded.value = fetched
  }

  return { definitions, byType, load }
}
