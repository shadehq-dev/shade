<script setup lang="ts">
import type { BlockNode } from '../../../../blocks/types'
import type { Paginated } from '../../../../platform/common'

/** What both page and entry histories return (pages: `PageVersionSummary`, entries: `EntryVersionSummary`). */
interface VersionSummary {
  id: string
  note: string | null
  authorName: string | null
  createdAt: string
}

/** A loaded version: pages carry `content`, entries carry `data` (whose `content` holds blocks when present). */
interface LoadedVersion {
  id: string
  content?: BlockNode[]
  data?: Record<string, unknown>
}

/**
 * Version history slide-over for pages and collection entries: newest first, a preview of each version's blocks
 * (when it has any) and "Restore", which copies that version into a new one (history is never rewritten). Uses the
 * editor's `baseVersionId` for the conflict guard; without it, the newest version in the list.
 */
const props = defineProps<{
  /** Page id; or use `basePath` for other entries. */
  pageId?: string
  /** API path of the entry, e.g. `/api/collections/team-members/<id>`. Default `/api/pages/<pageId>`. */
  basePath?: string
  publishedVersionId: string | null
  baseVersionId?: string | null
  /** Permission needed to restore (default `pages.update`). */
  canRestore?: boolean
}>()

const base = computed(() => props.basePath ?? `/api/pages/${props.pageId}`)

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  restored: [versionId: string]
}>()

const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const { byType, load: loadBlocks } = useBlockDefinitions()

const perPage = 20
const versions = ref<Paginated<VersionSummary>>({ items: [], total: 0, page: 1, perPage })
const loading = ref(false)

async function load(page = 1) {
  loading.value = true
  try {
    const result = await $fetch<Paginated<VersionSummary>>(`${base.value}/versions`, { query: { page, perPage } })
    versions.value = page === 1 ? result : { ...result, items: [...versions.value.items, ...result.items] }
  } catch (error) {
    toast.add({ title: t('pages.history.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    loading.value = false
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  expanded.value = null
  void load()
  void loadBlocks().catch(() => {})
})

const hasMore = computed(() => versions.value.items.length < versions.value.total)

// Preview: the version's blocks as an outline (type and headline-like text).
const expanded = ref<string | null>(null)
const previews = ref<Record<string, BlockNode[] | null>>({})
async function toggle(version: VersionSummary) {
  expanded.value = expanded.value === version.id ? null : version.id
  if (expanded.value && previews.value[version.id] === undefined) {
    try {
      const loaded = await $fetch<LoadedVersion>(`${base.value}/versions/${version.id}`)
      const blocks = loaded.content ?? loaded.data?.content
      previews.value[version.id] = Array.isArray(blocks) ? blocks as BlockNode[] : null
    } catch (error) {
      toast.add({ title: t('pages.history.versionLoadFailed'), description: apiErrorMessage(error), color: 'error' })
    }
  }
}

function summaryOf(props: Record<string, unknown>): string {
  for (const key of ['headline', 'title', 'heading', 'label']) {
    const value = props[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

async function restore(version: VersionSummary) {
  const ok = await confirm({
    title: t('pages.history.restoreConfirm.title'),
    description: t('pages.history.restoreConfirm.description', { date: new Date(version.createdAt).toLocaleString(locale.value) }),
    confirmLabel: t('pages.history.restore')
  })
  if (!ok) return
  try {
    const restored = await $fetch<{ id: string, meta?: { latestVersionId: string | null } }>(`${base.value}/versions/${version.id}/restore`, {
      method: 'POST',
      body: { baseVersionId: props.baseVersionId ?? versions.value.items[0]?.id ?? null }
    })
    toast.add({ title: t('pages.history.restored'), description: t('pages.history.restoredDescription'), color: 'success' })
    // Pages answer with the new version, entries with the entry.
    emit('restored', restored.meta?.latestVersionId ?? restored.id)
    await load()
  } catch (error) {
    const api = apiErrorOf(error)
    toast.add({
      title: api?.code === 'CONFLICT' ? t('pages.history.conflict') : t('pages.history.restoreFailed'),
      description: api?.code === 'CONFLICT' ? t('pages.history.conflictDescription') : apiErrorMessage(error),
      color: 'error'
    })
  }
}
</script>

<template>
  <USlideover v-model:open="open" :title="t('pages.history.title')">
    <template #body>
      <ul class="flex flex-col divide-y divide-default">
        <li v-for="(version, index) in versions.items" :key="version.id" class="py-3">
          <div class="flex items-center gap-3">
            <button type="button" class="min-w-0 flex-1 text-left" @click="toggle(version)">
              <p class="text-sm font-medium text-highlighted" :title="new Date(version.createdAt).toLocaleString(locale)">
                {{ timeAgo(version.createdAt) }}
                <span v-if="index === 0" class="font-normal text-muted">{{ t('pages.history.latest') }}</span>
              </p>
              <p class="truncate text-sm text-muted">
                {{ version.authorName ?? t('pages.history.unknownAuthor') }}<template v-if="version.note">
                  · {{ version.note }}
                </template>
              </p>
            </button>
            <UBadge
              v-if="version.id === publishedVersionId"
              color="success"
              variant="subtle"
              :label="t('pages.history.published')"
            />
            <UButton
              v-if="index > 0 && (canRestore ?? can('pages.update'))"
              size="sm"
              color="neutral"
              variant="outline"
              :label="t('pages.history.restore')"
              @click="restore(version)"
            />
          </div>
          <ol v-if="expanded === version.id" class="mt-2 flex flex-col gap-1 rounded-md bg-elevated/50 p-2 text-sm">
            <li v-if="previews[version.id] === undefined" class="text-muted">
              {{ t('pages.history.loading') }}
            </li>
            <li v-else-if="previews[version.id] === null" class="text-muted">
              {{ version.note ?? t('pages.history.savedVersion') }}
            </li>
            <li v-else-if="!previews[version.id]!.length" class="text-muted">
              {{ t('pages.history.noBlocks') }}
            </li>
            <li v-for="block in previews[version.id] ?? []" :key="block.id" class="flex items-center gap-2">
              <UIcon :name="byType.get(block.type)?.icon ?? 'i-lucide-square'" class="size-4 shrink-0 text-muted" />
              <span class="font-medium">{{ byType.get(block.type)?.label ?? block.type }}</span>
              <span class="truncate text-muted">{{ summaryOf(block.props) }}</span>
            </li>
          </ol>
        </li>
      </ul>
      <div v-if="hasMore" class="flex justify-center pt-3">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('pages.history.loadOlder')"
          :loading="loading"
          @click="load(versions.page + 1)"
        />
      </div>
      <UEmpty v-if="!loading && !versions.items.length" icon="i-lucide-history" :description="t('pages.history.empty')" />
    </template>
  </USlideover>
</template>
