<script setup lang="ts">
/**
 * `ListDetail`: a table of orders (with `wideOnly` and `phoneLine`) and the selected one beside it from `lg`, as a
 * sheet below. Its detail is built from the other patterns.
 */
const { t } = useI18n()
const UButton = resolveComponent('UButton')
const StatusBadge = resolveComponent('StatusBadge')
const tones = { paid: 'success', pending: 'warning', shipped: 'info' } as const
type State = keyof typeof tones
const orders: { id: string, number: string, name: string, status: State, total: string }[] = [
  { id: '1', number: '2026-000041', name: 'Ann Voorbeeld', status: 'paid', total: '€ 24,95' },
  { id: '2', number: '2026-000042', name: 'Bram de Vries', status: 'pending', total: '€ 12,50' },
  { id: '3', number: '2026-000043', name: 'Chris Jansen', status: 'shipped', total: '€ 89,00' }
]
const selectedId = ref<string | null>(null)
const selected = computed(() => orders.find(order => order.id === selectedId.value) ?? null)
const open = computed({
  get: () => !!selected.value,
  set: (value: boolean) => {
    if (!value) selectedId.value = null
  }
})
const label = (status: State) => t(`gallery.patterns.statusBadge.${status}`)

interface Cell { row: { original: typeof orders[number] } }
const columns = computed(() => [
  {
    accessorKey: 'number',
    header: t('gallery.patterns.listDetail.number'),
    cell: ({ row }: Cell) => [
      h(UButton, { variant: 'link', color: 'neutral', class: 'p-0 font-medium', label: row.original.number, onClick: () => (selectedId.value = row.original.id) }),
      phoneLine(row.original.name)
    ]
  },
  { accessorKey: 'name', header: t('gallery.patterns.listDetail.customer'), meta: wideOnly },
  { accessorKey: 'status', header: t('gallery.patterns.listDetail.status'), cell: ({ row }: Cell) => h(StatusBadge, { status: row.original.status, tones, label: label(row.original.status) }) },
  { accessorKey: 'total', header: t('gallery.patterns.listDetail.total') }
])
</script>

<template>
  <ListDetail v-model:open="open" :title="selected ? t('gallery.patterns.listDetail.order', { number: selected.number }) : ''">
    <UTable :data="orders" :columns="columns" />
    <template #detail>
      <div v-if="selected" class="flex flex-col gap-4">
        <KeyValue
          :items="[
            { key: 'status', label: t('gallery.patterns.listDetail.status') },
            { key: 'customer', label: t('gallery.patterns.listDetail.customer'), value: selected.name },
            { key: 'total', label: t('gallery.patterns.listDetail.total'), value: selected.total }
          ]"
        >
          <template #status>
            <StatusBadge :status="selected.status" :tones="tones" :label="label(selected.status)" />
          </template>
        </KeyValue>
        <Timeline :items="[{ key: 'placed', title: t('gallery.patterns.timeline.placed'), at: '2026-11-12T13:03:00Z', by: selected.name }]" />
      </div>
    </template>
  </ListDetail>
</template>
