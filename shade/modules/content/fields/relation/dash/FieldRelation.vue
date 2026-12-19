<script setup lang="ts">
import type { FieldOf } from '../../descriptor'
import type { Paginated } from '../../../../../kernel/common'

/** What the picker shows of a linked entry (the collections API's entries). */
interface LinkedEntry { id: string, data: Record<string, unknown>, meta: { status: 'draft' | 'published' } }

/**
 * Picks one (or many) entries of `field.to`. Options come from `GET /api/collections/<to>?search=` (the target's
 * title field as label, searched on the server); the chosen entries are loaded once so their labels show even
 * when they are not in the current search results. `many` keeps the chosen order (stored as `position`).
 */
const props = defineProps<{ field: FieldOf<'relation'>, path?: string }>()
const model = defineModel<string | string[] | null>()
const { t } = useI18n()

const target = computed(() => useCollections().bySlug.get(props.field.to))
const titleField = computed(() => target.value?.titleField ?? target.value?.fields.find(field => field.kind === 'text')?.name)

const labelOf = (entry: LinkedEntry) => {
  const value = titleField.value ? entry.data[titleField.value] : null
  const title = typeof value === 'string' && value.trim() ? value : t('common.untitled')
  return entry.meta.status === 'draft' ? t('app.fields.relation.draft', { title }) : title
}

const search = ref('')
const debouncedSearch = refDebounced(search, 250)
const { data: results } = useFetch<Paginated<LinkedEntry>>(() => `/api/collections/${props.field.to}`, {
  query: computed(() => ({ perPage: 20, ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}) })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

// Labels for the chosen ids, loaded once per id.
const selectedIds = computed(() => (Array.isArray(model.value) ? model.value : model.value ? [model.value] : []))
const known = ref(new Map<string, string>())
watch([results, selectedIds], async () => {
  for (const entry of results.value.items) known.value.set(entry.id, labelOf(entry))
  const missing = selectedIds.value.filter(id => !known.value.has(id))
  await Promise.all(missing.map(async (id) => {
    try {
      known.value.set(id, labelOf(await $fetch<LinkedEntry>(`/api/collections/${props.field.to}/${id}`)))
    } catch {
      known.value.set(id, t('app.fields.relation.missing'))
    }
  }))
}, { immediate: true })

const options = computed(() => {
  const ids = [...new Set([...selectedIds.value, ...results.value.items.map(entry => entry.id)])]
  return ids.map(id => ({ label: known.value.get(id) ?? '…', value: id }))
})
</script>

<template>
  <USelectMenu
    v-if="field.many"
    v-model:search-term="search"
    :model-value="Array.isArray(model) ? model : []"
    :items="options"
    value-key="value"
    multiple
    ignore-filter
    :placeholder="t('app.fields.relation.placeholder', { label: field.label.toLowerCase() })"
    class="w-full"
    @update:model-value="model = $event"
  />
  <USelectMenu
    v-else
    v-model:search-term="search"
    :model-value="typeof model === 'string' ? model : undefined"
    :items="options"
    value-key="value"
    ignore-filter
    :placeholder="t('app.fields.relation.placeholder', { label: field.label.toLowerCase() })"
    class="w-full"
    @update:model-value="model = $event ?? null"
  />
</template>
