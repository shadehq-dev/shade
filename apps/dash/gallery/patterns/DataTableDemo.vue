<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

/** `DataTable`: a filled table with its pager, then the loading, error and empty states. */
const { t } = useI18n()

interface Row { id: number, name: string, state: string, amount: number }
const rows: Row[] = [
  { id: 1, name: t('gallery.patterns.dataTable.row1'), state: t('gallery.patterns.dataTable.paid'), amount: 1250 },
  { id: 2, name: t('gallery.patterns.dataTable.row2'), state: t('gallery.patterns.dataTable.pending'), amount: 890 },
  { id: 3, name: t('gallery.patterns.dataTable.row3'), state: t('gallery.patterns.dataTable.paid'), amount: 2100 }
]
const columns: TableColumn<Row>[] = [
  { accessorKey: 'name', header: t('gallery.patterns.dataTable.name') },
  { accessorKey: 'state', header: t('gallery.patterns.dataTable.state') },
  { accessorKey: 'amount', header: t('gallery.patterns.dataTable.amount'), meta: { class: { th: 'text-right', td: 'text-right font-mono' } } }
]

const page = ref(1)
const state = ref<'filled' | 'loading' | 'error' | 'empty'>('filled')
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap gap-2">
      <UButton
        v-for="s in ['filled', 'loading', 'error', 'empty'] as const"
        :key="s"
        :label="t(`gallery.patterns.dataTable.${s}`)"
        :color="state === s ? 'primary' : 'neutral'"
        :variant="state === s ? 'solid' : 'outline'"
        size="sm"
        @click="state = s"
      />
    </div>
    <DataTable
      v-model:page="page"
      :data="state === 'filled' ? rows : []"
      :columns="columns"
      :loading="state === 'loading'"
      :error="state === 'error' ? new Error('Failed to load') : undefined"
      :total="state === 'filled' ? 42 : undefined"
      :per-page="state === 'filled' ? 25 : undefined"
      empty-icon="i-lucide-inbox"
      :empty-title="t('gallery.patterns.dataTable.emptyTitle')"
      :empty-description="t('gallery.patterns.dataTable.emptyDescription')"
      @retry="state = 'filled'"
    />
  </div>
</template>
