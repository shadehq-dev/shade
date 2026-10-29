<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { AiChange } from '../../../publishing/shared'
import type { Paginated } from '../../../../kernel/common'
import { diffEntryData, type FieldChange } from '../../../entries/shared'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'content.read' })

/**
 * Changes the AI made through MCP, to pages and to the entries of other collections (decision 23), for review:
 * awaiting review (still the latest version, not published) or all. Each can be opened in its editor, compared with
 * the version before it (field by field: title, SEO and blocks), or reverted, which restores the previous version as
 * a new version.
 */
const { t, locale } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()
const { load: loadDefinitions } = useBlockDefinitions()
const { bySlug } = useCollections()
useSeoMeta({ title: () => t('ai.changes.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')

const pendingOnly = ref(true)
const page = ref(1)
watch(pendingOnly, () => {
  page.value = 1
})

const { data, error, refresh } = await useFetch<Paginated<AiChange>>('/api/ai-changes', {
  query: { pendingOnly, page, perPage: 20 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const diffOpen = ref(false)
const diffChange = ref<AiChange | null>(null)
const diff = ref<FieldChange[] | null>(null)

/** Where the entry is edited, and where its versions are read. */
const editorUrl = useEditorUrl()
const editorOf = (change: AiChange) => editorUrl(change.collection, change.entryId)
const apiOf = (change: AiChange) => `/api/collections/${change.collection}/${change.entryId}`

async function openDiff(change: AiChange) {
  diffChange.value = change
  diff.value = null
  diffOpen.value = true
  await loadDefinitions().catch(() => null)
  const version = (id: string) => $fetch<{ data: Record<string, unknown> }>(`${apiOf(change)}/versions/${id}`)
  const [after, before] = await Promise.all([version(change.versionId), change.previousVersionId ? version(change.previousVersionId) : null])
  diff.value = diffEntryData(bySlug.get(change.collection)?.fields ?? [], before?.data ?? {}, after.data, locale.value)
}

/** Updating the entry, which a revert does. */
const canUpdate = (change: AiChange) => can(`collections.${change.collection}.update` as never)

async function revert(change: AiChange) {
  const ok = await confirm({
    title: t('ai.changes.revert.title', { title: change.title }),
    description: t('ai.changes.revert.description'),
    confirmLabel: t('ai.changes.actions.revert'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/ai-changes/${change.versionId}/revert`, { method: 'POST', query: { collection: change.collection } })
    toast.add({ title: t('ai.changes.revert.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('ai.changes.revert.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

function rowActions(change: AiChange): DropdownMenuItem[] {
  return [
    { label: t('ai.changes.actions.openInEditor'), icon: 'i-lucide-pencil', to: editorOf(change) },
    { label: t('ai.changes.actions.viewChanges'), icon: 'i-lucide-git-compare', onSelect: () => void openDiff(change) },
    { type: 'separator' },
    {
      label: t('ai.changes.actions.revert'),
      icon: 'i-lucide-undo-2',
      color: 'error',
      disabled: !change.previousVersionId || !canUpdate(change),
      onSelect: () => void revert(change)
    }
  ]
}

const columns = computed<TableColumn<AiChange>[]>(() => [
  {
    accessorKey: 'title',
    header: t('ai.changes.columns.page'),
    cell: ({ row }) => h('div', { class: 'flex flex-col' }, [
      h(resolveComponent('NuxtLink'), { to: editorOf(row.original), class: 'font-medium text-highlighted hover:underline' }, () => row.original.title || '—'),
      h('span', { class: 'text-xs text-muted' }, bySlug.get(row.original.collection)?.labels.singular ?? row.original.collection)
    ])
  },
  { accessorKey: 'authorName', header: t('ai.changes.columns.aiUser') },
  { accessorKey: 'note', header: t('ai.changes.columns.note'), cell: ({ row }) => row.original.note ?? '—' },
  { accessorKey: 'createdAt', header: t('ai.changes.columns.when'), cell: ({ row }) => timeAgo(row.original.createdAt) },
  {
    id: 'state',
    header: t('ai.changes.columns.state'),
    cell: ({ row }) => row.original.isPublished
      ? h(UBadge, { color: 'success', variant: 'subtle' }, () => t('ai.changes.states.published'))
      : row.original.isLatest
        ? h(UBadge, { color: 'warning', variant: 'subtle' }, () => t('ai.changes.states.awaitingReview'))
        : h(UBadge, { color: 'neutral', variant: 'subtle' }, () => t('ai.changes.states.superseded'))
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
      h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'aria-label': t('ai.changes.actions.label', { title: row.original.title }) })
    ))
  }
])
</script>

<template>
  <UDashboardPanel id="ai-changes">
    <template #header>
      <UDashboardNavbar :title="t('ai.changes.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <USwitch v-model="pendingOnly" :label="t('ai.changes.awaitingReviewOnly')" />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <!-- Rows keyed by the change, so a row's open menu stays with it when the list refreshes. -->
      <UTable
        v-else
        :data="data.items"
        :columns="columns"
        :get-row-id="(change: AiChange) => change.versionId"
      >
        <template #empty>
          <ListEmpty icon="i-lucide-sparkles" :title="t('ai.changes.empty')" />
        </template>
      </UTable>
      <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />

      <USlideover v-model:open="diffOpen" :title="t('ai.changes.diffTitle')" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <p class="mb-4 text-sm text-muted">
            {{ diffChange?.previousVersionId ? t('ai.changes.comparing', { title: diffChange?.title ?? '' }) : t('ai.changes.createdByAi') }}
          </p>
          <ListLoading v-if="diff === null" />
          <p v-else-if="!diff.length" class="text-sm">
            {{ t('ai.changes.diff.none') }}
          </p>
          <FieldChangeList v-else :changes="diff" data-testid="ai-diff" />
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>
