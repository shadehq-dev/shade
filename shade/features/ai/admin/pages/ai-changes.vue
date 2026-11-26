<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { AiChange } from '../../../content-delivery/shared'
import type { FieldChange } from '../../../entries/shared'
import { aiChangeTitle } from '../utils/ai-change-title.ts'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'content.read' })

/**
 * Changes the AI made through MCP, to pages and to the entries of other collections (decision editorial:0001 point 10), for a
 * person to look at: awaiting review (still the latest version, not published) or all. Each can be opened in its editor,
 * compared with the version before it (field by field, a json field as the plugin checking it describes its changes),
 * published (the AI's version goes live as the person who clicks, decision 0002 point 3), or reverted, which restores
 * the previous version as a new version.
 */
const { t } = useI18n()
const toast = useToast()
const can = useCan()
const { bySlug } = useCollections()
/** The change's title; a singleton's is its collection's label, in the admin's language. */
const titleOf = (change: AiChange) => aiChangeTitle(change, bySlug.get(change.collection)?.labels.singular)
useSeoMeta({ title: () => t('ai.changes.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')
const RelativeTime = resolveComponent('RelativeTime')

const pendingOnly = ref(true)
const { list: data, page, error, refresh } = useApiList<AiChange>('/api/ai-changes', { query: () => ({ pendingOnly: pendingOnly.value }) })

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
  diff.value = await $fetch<FieldChange[]>(`${apiOf(change)}/versions/${change.versionId}/changes`, { query: change.previousVersionId ? { since: change.previousVersionId } : {} })
}

/** Updating the entry, which a revert does; publishing it, which approving does. */
const canUpdate = (change: AiChange) => can(`collections.${change.collection}.update` as never)
const canPublish = (change: AiChange) => can(`collections.${change.collection}.publish` as never)

/** Approves: publishes the AI's version as the signed-in person (the entry's publish route checks their right). */
async function publish(change: AiChange) {
  try {
    await $fetch(`${apiOf(change)}/publish`, { method: 'POST', body: { versionId: change.versionId, note: 'Approved AI change' } })
    toast.add({ title: t('ai.changes.published', { title: titleOf(change) }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('ai.changes.publishFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const { run: revert } = useConfirmedAction<AiChange>({
  confirm: change => ({
    title: t('ai.changes.revert.title', { title: titleOf(change) }),
    description: t('ai.changes.revert.description'),
    confirmLabel: t('ai.changes.actions.revert'),
    danger: true
  }),
  request: async (change) => {
    await $fetch(`/api/ai-changes/${change.versionId}/revert`, { method: 'POST', query: { collection: change.collection } })
  },
  done: () => t('ai.changes.revert.done'),
  failed: () => t('ai.changes.revert.failed'),
  refresh
})

function rowActions(change: AiChange): DropdownMenuItem[] {
  return [
    { label: t('ai.changes.actions.openInEditor'), icon: 'i-lucide-pencil', to: editorOf(change) },
    { label: t('ai.changes.actions.viewChanges'), icon: 'i-lucide-git-compare', onSelect: () => void openDiff(change) },
    {
      label: t('ai.changes.actions.publish'),
      icon: 'i-lucide-upload',
      // Only a version still awaiting: what is live, or was replaced by a later save, is not the AI's to publish now.
      disabled: !change.isLatest || change.isPublished || !canPublish(change),
      onSelect: () => void publish(change)
    },
    { type: 'separator' },
    {
      label: t('ai.changes.actions.revert'),
      icon: 'i-lucide-undo-2',
      color: 'error',
      // Only the latest version: reverting a superseded one would undo the later versions too (the API refuses it).
      disabled: !change.previousVersionId || !change.isLatest || !canUpdate(change),
      onSelect: () => void revert(change)
    }
  ]
}

const columns = computed<TableColumn<AiChange>[]>(() => [
  {
    accessorKey: 'title',
    header: t('ai.changes.columns.page'),
    cell: ({ row }) => h('div', { class: 'flex flex-col' }, [
      h(resolveComponent('NuxtLink'), { to: editorOf(row.original), class: 'font-medium text-highlighted hover:underline' }, () => titleOf(row.original) || '—'),
      h('span', { class: 'text-xs text-muted' }, bySlug.get(row.original.collection)?.labels.singular ?? row.original.collection)
    ])
  },
  { accessorKey: 'authorName', header: t('ai.changes.columns.aiTeamMember') },
  { accessorKey: 'note', header: t('ai.changes.columns.note'), cell: ({ row }) => row.original.note ?? '—' },
  { accessorKey: 'createdAt', header: t('ai.changes.columns.when'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }) },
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
      h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'aria-label': t('ai.changes.actions.label', { title: titleOf(row.original) }) })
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
          <ListEmpty icon="i-lucide-sparkles" :title="pendingOnly ? t('ai.changes.emptyAwaiting') : t('ai.changes.empty')">
            <UButton
              v-if="pendingOnly"
              :label="t('ai.changes.showAll')"
              color="neutral"
              variant="outline"
              @click="pendingOnly = false"
            />
          </ListEmpty>
        </template>
      </UTable>
      <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />

      <USlideover v-model:open="diffOpen" :title="t('ai.changes.diffTitle')" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <p class="mb-4 text-sm text-muted">
            {{ diffChange?.previousVersionId ? t('ai.changes.comparing', { title: diffChange ? titleOf(diffChange) : '' }) : t('ai.changes.createdByAi') }}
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
