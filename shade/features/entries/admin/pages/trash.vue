<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { EmptyTrashResult, TrashItem } from '../../shared'

/**
 * The trash (decision 0005 point 14): the entries and media deleted, newest first, with what the signed-in team member
 * may delete only. Restore puts an item back (an entry as a draft); Delete forever and Empty trash remove for good,
 * after a confirm. Retention empties it after its period, the date each row shows.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('entries.trash.title') })

const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')
const RelativeTime = resolveComponent('RelativeTime')

const type = ref<'all' | 'entry' | 'media'>('all')
const typeItems = computed(() => [
  { label: t('entries.trash.filters.all'), value: 'all' },
  { label: t('entries.trash.filters.entry'), value: 'entry' },
  { label: t('entries.trash.filters.media'), value: 'media' }
])
/** The filter that is on, a chip that takes it off (ListFilters). */
const activeFilters = computed(() => type.value === 'all'
  ? []
  : [{ label: `${t('entries.trash.filters.label')}: ${typeItems.value.find(item => item.value === type.value)?.label ?? type.value}`, clear: () => (type.value = 'all') }])
const { list, page, error, refresh } = useApiList<TrashItem>('/api/trash', { query: () => ({ type: type.value === 'all' ? undefined : type.value }) })
const busy = ref(false)

/** The item's own path under /api/trash. */
const pathOf = (item: TrashItem) => (item.type === 'media' ? `/api/trash/media/${item.id}` : `/api/trash/entries/${item.collection}/${item.id}`)

async function restore(item: TrashItem) {
  try {
    await $fetch(`${pathOf(item)}/restore`, { method: 'POST' })
    toast.add({ title: t('entries.trash.restored', { title: item.title }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('entries.trash.restoreFailed'), description: apiErrorMessage(error), color: 'error' })
  }
  await refresh()
}

async function purge(item: TrashItem) {
  const ok = await confirm({
    title: t('entries.trash.purgeConfirm.title', { title: item.title }),
    description: t('entries.trash.purgeConfirm.description'),
    confirmLabel: t('entries.trash.actions.purge'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(pathOf(item), { method: 'DELETE' })
    toast.add({ title: t('entries.trash.purged', { title: item.title }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('entries.trash.purgeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
  await refresh()
}

async function emptyTrash() {
  const ok = await confirm({
    title: t('entries.trash.emptyConfirm.title'),
    description: t('entries.trash.emptyConfirm.description'),
    confirmLabel: t('entries.trash.actions.empty'),
    danger: true
  })
  if (!ok) return
  busy.value = true
  try {
    const { deleted, kept } = await $fetch<EmptyTrashResult>('/api/trash', { method: 'DELETE' })
    toast.add({ title: kept ? t('entries.trash.emptiedKept', { count: deleted, kept }, deleted) : t('entries.trash.emptied', { count: deleted }, deleted), color: kept ? 'warning' : 'success' })
  } catch (error) {
    toast.add({ title: t('entries.trash.emptyFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
  await refresh()
}

/** An entry outside the member's entry limit (decision 0006 point 17) is listed, its actions off. */
function rowActions(item: TrashItem): DropdownMenuItem[] {
  return [
    { label: t('entries.trash.actions.restore'), icon: 'i-lucide-undo-2', disabled: !!item.limited, onSelect: () => void restore(item) },
    { type: 'separator' },
    { label: t('entries.trash.actions.purge'), icon: 'i-lucide-trash-2', color: 'error', disabled: !!item.limited, onSelect: () => void purge(item) }
  ]
}

const columns = computed<TableColumn<TrashItem>[]>(() => [
  {
    accessorKey: 'title',
    header: t('entries.trash.columns.item'),
    cell: ({ row }) => h('div', { class: 'flex flex-col' }, [
      h('span', { class: 'font-medium text-highlighted' }, row.original.title || '—'),
      h('span', { class: 'text-xs text-muted' }, row.original.collectionLabel ?? t('entries.trash.media')),
      row.original.limited ? h('span', { 'class': 'text-xs text-dimmed', 'data-testid': 'trash-limited' }, t('entries.trash.limited')) : null
    ])
  },
  { accessorKey: 'deletedBy', header: t('entries.trash.columns.deletedBy'), cell: ({ row }) => row.original.deletedBy ?? t('entries.trash.unknown') },
  { accessorKey: 'deletedAt', header: t('entries.trash.columns.deletedAt'), cell: ({ row }) => h(RelativeTime, { value: row.original.deletedAt }) },
  { accessorKey: 'purgeAt', header: t('entries.trash.columns.purgeAt'), cell: ({ row }) => formatDate(row.original.purgeAt, 'date') },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
      h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'aria-label': t('entries.trash.actions.label', { title: row.original.title }) })
    ))
  }
])
</script>

<template>
  <UDashboardPanel id="trash">
    <template #header>
      <UDashboardNavbar :title="t('entries.trash.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            :label="t('entries.trash.actions.empty')"
            icon="i-lucide-trash-2"
            color="error"
            variant="outline"
            :loading="busy"
            :disabled="!list.total"
            @click="emptyTrash"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p class="text-sm text-muted">
        {{ t('entries.trash.intro') }}
      </p>
      <ListFilters :active="activeFilters">
        <!-- A visible label: a select's name must hold the value it shows (WCAG 2.5.3). -->
        <UFormField :label="t('entries.trash.filters.label')">
          <USelect v-model="type" :items="typeItems" class="w-full" />
        </UFormField>
      </ListFilters>
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <template v-else>
        <UTable
          :data="list.items"
          :columns="columns"
          :get-row-id="(item: TrashItem) => `${item.type}:${item.collection ?? ''}:${item.id}`"
          data-testid="trash"
        >
          <template #empty>
            <ListEmpty icon="i-lucide-trash-2" :title="t('entries.trash.empty')" />
          </template>
        </UTable>
        <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
      </template>
    </template>
  </UDashboardPanel>
</template>
