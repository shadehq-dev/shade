<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Action, EntityDescriptor, EntityListColumn, RecordRow } from '@shadestack/core/schema'
import { entityCellText, entityWhereOf, fieldsByPath, registerEntityPermissions } from '../../utils/entity-views.ts'
import { useEntityList } from '../../composables/useEntityList.ts'

/**
 * The generated list of one record entity (RS5e): the declaration's descriptor (`GET /api/<module>/<entity>/descriptor`)
 * drives it — the field kinds' own list cells for the columns, ListFilters with the filterable fields, keyset paging, and
 * the phone line (`wideOnly`/`phoneLine`) in a `UTable`. A row opens the generated form (EntityForm) in the Sheet layout
 * (ListDetail: beside the list from `lg` up, a sheet from below on a phone); "New" starts one in the same place.
 * A module mounts this on its page with one line: `<EntityList module="…" entity="…" />`.
 */
const props = defineProps<{
  module: string
  entity: string
}>()

const { t, locale } = useI18n()
const can = useCan()
const label = useLabel()

const { data: descriptor, error: descriptorError, refresh: refreshDescriptor } = await useFetch<EntityDescriptor>(() => `/api/${props.module}/${props.entity}/descriptor`)

// The descriptor's actions are the module's; declared client-side so useCan knows them (the API enforces them anyway).
watch(descriptor, (value) => {
  if (value) registerEntityPermissions(value)
}, { immediate: true })

const labels = computed(() => (descriptor.value ? { singular: label(descriptor.value.labels.singular), plural: label(descriptor.value.labels.plural) } : { singular: props.entity, plural: props.entity }))
const fields = computed(() => (descriptor.value ? fieldsByPath(descriptor.value) : new Map()))

const search = ref('')
/** The ListFilters' search model: undefined (no search field) while the descriptor does not ask for search. */
const searchModel = computed({
  get: () => (descriptor.value?.list.search ? search.value : undefined),
  set: (value: string | undefined) => {
    search.value = value ?? ''
  }
})
const filterInputs = ref<Record<string, unknown>>({})
const sort = ref('')
const activeFilters = computed(() => (descriptor.value?.list.filters ?? [])
  .filter(filter => filterInputs.value[filter.path] !== undefined && filterInputs.value[filter.path] !== '' && filterInputs.value[filter.path] !== null)
  .map(filter => ({
    label: `${label(filter.label)}: ${filterValueText(filter)}`,
    clear: () => { filterInputs.value = { ...filterInputs.value, [filter.path]: undefined } }
  })))
const filterValueText = (filter: EntityListColumn & { options?: readonly { label: string, value: string }[] }) => {
  const value = filterInputs.value[filter.path]
  return filter.options?.find(option => option.value === value)?.label ?? String(value)
}

const { items, page, error, status, refresh, nextPage, prevPage, hasNext, hasPrev } = useEntityList(() => `/api/${props.module}/${props.entity}`, {
  query: () => ({ search: search.value || undefined, where: entityWhereOf(filterInputs.value, descriptor.value?.list.filters ?? []), sort: sort.value || undefined })
})

const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')

const selected = ref<string | null>(null)
const open = computed({
  get: () => selected.value !== null,
  set: (value: boolean) => {
    if (!value) selected.value = null
  }
})

const columns = computed<TableColumn<RecordRow>[]>(() => {
  const list = descriptor.value?.list
  if (!list) return []
  const cols: TableColumn<RecordRow>[] = list.columns.map((column, index) => ({
    accessorKey: column.path,
    header: label(column.label),
    cell: ({ row }: { row: { original: RecordRow } }) => {
      if (index !== 0) return cellText(column, row.original)
      const line = phoneLineOf(row.original, column.path)
      return [
        h(UButton, { 'variant': 'link', 'color': 'neutral', 'class': 'p-0 font-medium text-highlighted', 'label': cellText(column, row.original), 'onClick': () => (selected.value = row.original.id), 'data-testid': 'entity-open' }),
        ...(line.length ? [phoneLine(line.join(' · '))] : [])
      ]
    },
    ...(index === 0 ? {} : { meta: wideOnly })
  }))
  cols.push({
    accessorKey: 'meta.createdAt',
    header: t('common.entities.created'),
    cell: ({ row }: { row: { original: RecordRow } }) => h(RelativeTime, { value: row.original.meta.createdAt }),
    meta: wideOnly
  })
  return cols
})

function cellText(column: EntityListColumn, row: RecordRow): string {
  return entityCellText(column, fields.value.get(column.path), row.data[column.path], t, locale.value)
}

/** What the wide-only columns hold, on the first cell's muted second line on a phone (each value once in the page). */
function phoneLineOf(row: RecordRow, first: string): string[] {
  const list = descriptor.value?.list
  if (!list) return []
  return list.columns.filter(column => column.path !== first).flatMap((column) => {
    const value = cellText(column, row)
    return value ? [`${label(column.label)}: ${value}`] : []
  })
}

const canCreate = computed(() => descriptor.value ? can(descriptor.value.permissions.create as Action) : false)
const title = computed(() => selected.value && selected.value !== 'new' ? labels.value.singular : t('common.entities.new', { item: labels.value.singular }))

function saved() {
  selected.value = null
  refresh()
}
function deleted() {
  selected.value = null
  refresh()
}
</script>

<template>
  <div class="flex flex-col gap-4" data-testid="entity-list">
    <ListError v-if="descriptorError" :error="descriptorError" @retry="refreshDescriptor()" />
    <ListLoading v-else-if="!descriptor" />
    <template v-else-if="descriptor">
      <div class="flex items-center justify-between gap-2">
        <ListFilters
          v-if="descriptor.list.search || descriptor.list.filters.length"
          v-model:search="searchModel"
          :active="activeFilters"
          :search-placeholder="t('common.list.search')"
        >
          <div v-for="filter in descriptor.list.filters" :key="filter.path" class="flex flex-col gap-1">
            <label :for="`entity-filter-${filter.path}`" class="text-sm font-medium">{{ label(filter.label) }}</label>
            <USelect
              v-if="filter.options"
              :id="`entity-filter-${filter.path}`"
              :model-value="(filterInputs[filter.path] as string | undefined) ?? ''"
              :items="[{ label: t('common.list.done'), value: '' }, ...filter.options.map(option => ({ label: label(option.label), value: option.value }))]"
              @update:model-value="filterInputs = { ...filterInputs, [filter.path]: $event === null || $event === '' ? undefined : $event }"
            />
            <USelect
              v-else-if="filter.type === 'boolean'"
              :id="`entity-filter-${filter.path}`"
              :model-value="filterInputs[filter.path] === undefined ? '' : String(filterInputs[filter.path])"
              :items="[{ label: t('common.list.done'), value: '' }, { label: '✓', value: 'true' }, { label: '✗', value: 'false' }]"
              @update:model-value="filterInputs = { ...filterInputs, [filter.path]: $event === '' || $event === null ? undefined : $event === 'true' }"
            />
            <UInput
              v-else
              :id="`entity-filter-${filter.path}`"
              :model-value="(filterInputs[filter.path] as string | undefined) ?? ''"
              @update:model-value="filterInputs = { ...filterInputs, [filter.path]: $event === null || $event === '' ? undefined : $event }"
            />
          </div>
        </ListFilters>
        <UButton
          v-if="canCreate"
          icon="i-lucide-plus"
          :label="t('common.entities.new', { item: labels.singular })"
          data-testid="entity-new"
          @click="selected = 'new'"
        />
      </div>

      <ListError v-if="error" :error="error" @retry="refresh()" />
      <ListDetail v-else v-model:open="open" :title="title">
        <UTable
          :data="items"
          :columns="columns"
          :get-row-id="(row: RecordRow) => row.id"
          :loading="status === 'pending'"
        >
          <template #empty>
            <ListEmpty icon="i-lucide-list" :title="search ? t('common.list.noMatches', { query: search }) : t('common.entities.empty')">
              <UButton
                v-if="search"
                :label="t('common.list.clearSearch')"
                color="neutral"
                variant="outline"
                @click="search = ''"
              />
            </ListEmpty>
          </template>
        </UTable>
        <template #detail>
          <EntityForm
            :id="selected && selected !== 'new' ? selected : null"
            :descriptor="descriptor"
            @saved="saved"
            @deleted="deleted"
          />
        </template>
      </ListDetail>

      <div v-if="hasNext || hasPrev" class="flex items-center justify-end gap-2" data-testid="entity-pager">
        <span class="text-sm text-muted">{{ t('common.entities.page', { page }) }}</span>
        <UButton
          :label="t('common.entities.previous')"
          color="neutral"
          variant="outline"
          :disabled="!hasPrev"
          data-testid="entity-prev"
          @click="prevPage"
        />
        <UButton
          :label="t('common.entities.next')"
          color="neutral"
          variant="outline"
          :disabled="!hasNext"
          data-testid="entity-next"
          @click="nextPage"
        />
      </div>
    </template>
  </div>
</template>
