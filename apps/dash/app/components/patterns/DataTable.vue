<script setup lang="ts" generic="T">
import type { TableColumn } from '@nuxt/ui'

/**
 * A data table with its states (an admin pattern, decision 0012 point 16): the loading spinner, the load error with
 * its retry, the table itself with its empty state, and the pager — the five parts every list screen wires together
 * (`ListLoading`, `ListError`, `UTable`, `ListEmpty`, `ListPager`). `data` and `columns` are Nuxt UI's `UTable`'s;
 * `loading` and `error` switch what shows; `emptyIcon`, `emptyTitle` and `emptyDescription` say what an empty list
 * says; `total` and `perPage` with `v-model:page` add the pager (none without `total`). The table's own slots pass
 * through; `select` re-emits the table's row selection; `retry` asks a failed load again.
 */
withDefaults(defineProps<{
  data: T[]
  columns: TableColumn<T>[]
  loading?: boolean
  error?: unknown
  emptyIcon?: string
  emptyTitle?: string
  emptyDescription?: string
  total?: number
  perPage?: number
}>(), {
  loading: false,
  error: undefined,
  emptyIcon: 'i-lucide-inbox',
  emptyTitle: undefined,
  emptyDescription: undefined,
  total: undefined,
  perPage: undefined
})
const emit = defineEmits<{ retry: [], select: [event: Event, row: { original: T }] }>()
const page = defineModel<number>('page', { default: 1 })
</script>

<template>
  <div class="flex flex-col gap-4">
    <ListLoading v-if="loading" />
    <ListError v-else-if="error" :error="error" @retry="emit('retry')" />
    <template v-else>
      <UTable
        :data="data"
        :columns="columns"
        @select="(event: Event, row: { original: T }) => emit('select', event, row)"
      >
        <template #empty>
          <ListEmpty :icon="emptyIcon" :title="emptyTitle" :description="emptyDescription">
            <slot name="empty-actions" />
          </ListEmpty>
        </template>
        <template v-for="(_, name) in $slots" :key="name" #[name]="slotProps">
          <slot :name="name" v-bind="slotProps" />
        </template>
      </UTable>
      <ListPager
        v-if="total !== undefined && perPage !== undefined"
        v-model:page="page"
        :total="total"
        :per-page="perPage"
      />
    </template>
  </div>
</template>
