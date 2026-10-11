<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { AiChange, PageVersion } from '../../../pages/shared/pages'
import type { Paginated } from '../../../../platform/common'
import { diffBlocks, type BlockChange } from '../utils/diff'

/**
 * Page changes the AI made through MCP, for review: awaiting review (still the page's latest version) or all.
 * Each can be opened in the editor, compared with the version before it (block by block), or reverted, which
 * restores the previous version as a new version.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()
const { byType, load: loadDefinitions } = useBlockDefinitions()
useSeoMeta({ title: () => t('ai.changes.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')

const pendingOnly = ref(true)
const page = ref(1)
watch(pendingOnly, () => {
  page.value = 1
})

const { data, refresh } = await useFetch<Paginated<AiChange>>('/api/ai-changes', {
  query: { pendingOnly, page, perPage: 20 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const diffOpen = ref(false)
const diffChange = ref<AiChange | null>(null)
const diff = ref<BlockChange[] | null>(null)

async function openDiff(change: AiChange) {
  diffChange.value = change
  diff.value = null
  diffOpen.value = true
  await loadDefinitions().catch(() => null)
  const version = (id: string) => $fetch<PageVersion>(`/api/pages/${change.pageId}/versions/${id}`)
  const [after, before] = await Promise.all([version(change.versionId), change.previousVersionId ? version(change.previousVersionId) : null])
  diff.value = diffBlocks(before?.content ?? [], after.content)
}

async function revert(change: AiChange) {
  const ok = await confirm({
    title: t('ai.changes.revert.title', { title: change.pageTitle }),
    description: t('ai.changes.revert.description'),
    confirmLabel: t('ai.changes.actions.revert'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/ai-changes/${change.versionId}/revert`, { method: 'POST' })
    toast.add({ title: t('ai.changes.revert.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('ai.changes.revert.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

function rowActions(change: AiChange): DropdownMenuItem[] {
  return [
    { label: t('ai.changes.actions.openInEditor'), icon: 'i-lucide-pencil', to: `/pages/${change.pageId}` },
    { label: t('ai.changes.actions.viewChanges'), icon: 'i-lucide-git-compare', onSelect: () => void openDiff(change) },
    { type: 'separator' },
    {
      label: t('ai.changes.actions.revert'),
      icon: 'i-lucide-undo-2',
      color: 'error',
      disabled: !change.previousVersionId || !can('pages.update'),
      onSelect: () => void revert(change)
    }
  ]
}

const columns = computed<TableColumn<AiChange>[]>(() => [
  {
    accessorKey: 'pageTitle',
    header: t('ai.changes.columns.page'),
    cell: ({ row }) => h(resolveComponent('NuxtLink'), { to: `/pages/${row.original.pageId}`, class: 'font-medium text-highlighted hover:underline' }, () => row.original.pageTitle)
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
      h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'aria-label': t('ai.changes.actions.label', { title: row.original.pageTitle }) })
    ))
  }
])

const kindLabel = (change: BlockChange) => t(`ai.changes.diff.${change.kind}`)
const kindColor = (change: BlockChange) => ({ added: 'success', removed: 'error', moved: 'neutral', changed: 'warning' } as const)[change.kind]
const blockLabel = (change: BlockChange) => byType.value.get(change.block.type)?.label ?? change.block.type
function propLabels(change: BlockChange): string {
  if (change.kind !== 'changed') return ''
  const fields = byType.value.get(change.block.type)?.fields ?? []
  const names = change.props.map(name => fields.find(field => field.name === name)?.label ?? name)
  return [...names, ...(change.variant ? [t('ai.changes.diff.style')] : [])].join(', ')
}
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
      <UTable :data="data.items" :columns="columns" :empty="t('ai.changes.empty')" />
      <div class="flex justify-end">
        <UPagination v-model:page="page" :items-per-page="data.perPage" :total="data.total" />
      </div>

      <USlideover v-model:open="diffOpen" :title="t('ai.changes.diffTitle')" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <p class="mb-4 text-sm text-muted">
            {{ diffChange?.previousVersionId ? t('ai.changes.comparing', { title: diffChange?.pageTitle ?? '' }) : t('ai.changes.createdByAi') }}
          </p>
          <UEmpty v-if="diff === null" icon="i-lucide-loader-circle" />
          <p v-else-if="!diff.length" class="text-sm">
            {{ t('ai.changes.diff.none') }}
          </p>
          <ul v-else class="flex flex-col gap-2" data-testid="ai-diff">
            <li v-for="(change, index) in diff" :key="`${change.kind}-${change.block.id}-${index}`" class="flex items-start gap-2 text-sm">
              <UBadge
                :color="kindColor(change)"
                variant="subtle"
                :label="kindLabel(change)"
                class="shrink-0"
              />
              <span>
                <span class="font-medium">{{ blockLabel(change) }}</span>
                <span v-if="change.kind === 'changed'" class="text-muted"> · {{ propLabels(change) }}</span>
              </span>
            </li>
          </ul>
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>
