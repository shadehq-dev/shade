<script setup lang="ts">
import { diffBlocks } from '../../../../blocks/tree/diff'
import type { BlockNode } from '../../../../blocks/types'
import type { Paginated } from '../../../../platform/common'
import { diffEntryData, type FieldChange } from '../../shared/diff'
import type { FieldDescriptor } from '../../shared/fields'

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
 *
 * Opening an older version also compares it with the newest one ("changes since this version"): field by field
 * with `fields` (entries, and pages with the pages collection's fields: title, slug and SEO too), block by block
 * otherwise. Versions load in `language`, the language being edited, so translated text is compared too.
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
  /** The collection's fields, to compare versions field by field. Without them only blocks are compared. */
  fields?: readonly FieldDescriptor[]
  /** The language being edited; null or missing for the default language. */
  language?: string | null
  /**
   * Runs before a restore, after the confirmation: the page editor saves what autosave has not sent yet, the entry
   * editor warns about unsaved changes. False stops the restore.
   */
  beforeRestore?: () => Promise<boolean>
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
    toast.add({ title: t('entries.history.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    loading.value = false
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  reset()
  void load()
  void loadBlocks().catch(() => {})
})

const hasMore = computed(() => versions.value.items.length < versions.value.total)

// An opened version: its blocks as an outline (type and headline-like text) and, for older versions, what changed
// since. Versions never change, so loaded ones are kept while the panel is open.
const expanded = ref<string | null>(null)
const previews = ref<Record<string, BlockNode[] | null>>({})
const comparisons = ref<Record<string, FieldChange[]>>({})
let loadedVersions = new Map<string, Promise<LoadedVersion>>()

function reset() {
  expanded.value = null
  previews.value = {}
  comparisons.value = {}
  loadedVersions = new Map()
}

function fetchVersion(id: string): Promise<LoadedVersion> {
  let loaded = loadedVersions.get(id)
  if (!loaded) {
    loaded = $fetch<LoadedVersion>(`${base.value}/versions/${id}`, { query: props.language ? { locale: props.language } : {} })
    loaded.catch(() => loadedVersions.delete(id))
    loadedVersions.set(id, loaded)
  }
  return loaded
}

function blocksOf(version: LoadedVersion): BlockNode[] | null {
  const blocks = version.content ?? version.data?.content
  return Array.isArray(blocks) ? blocks as BlockNode[] : null
}

function compare(before: LoadedVersion, after: LoadedVersion): FieldChange[] {
  if (props.fields) return diffEntryData(props.fields, before.data ?? {}, after.data ?? {})
  const changes = diffBlocks(blocksOf(before) ?? [], blocksOf(after) ?? [])
  return changes.length ? [{ kind: 'blocks', path: ['content'], labels: [], changes }] : []
}

async function toggle(version: VersionSummary) {
  expanded.value = expanded.value === version.id ? null : version.id
  if (!expanded.value || previews.value[version.id] !== undefined) return
  const latest = versions.value.items[0]
  try {
    const [loaded, newest] = await Promise.all([
      fetchVersion(version.id),
      latest && latest.id !== version.id ? fetchVersion(latest.id) : null
    ])
    if (newest) comparisons.value[version.id] = compare(loaded, newest)
    previews.value[version.id] = blocksOf(loaded)
  } catch (error) {
    toast.add({ title: t('entries.history.versionLoadFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const changeLabel = (change: FieldChange) => change.labels.join(' › ')

function summaryOf(props: Record<string, unknown>): string {
  for (const key of ['headline', 'title', 'heading', 'label']) {
    const value = props[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

async function restore(version: VersionSummary) {
  const ok = await confirm({
    title: t('entries.history.restoreConfirm.title'),
    description: t('entries.history.restoreConfirm.description', { date: new Date(version.createdAt).toLocaleString(locale.value) }),
    confirmLabel: t('entries.history.restore')
  })
  if (!ok) return
  if (props.beforeRestore && !(await props.beforeRestore())) return
  try {
    const restored = await $fetch<{ id: string, meta?: { latestVersionId: string | null } }>(`${base.value}/versions/${version.id}/restore`, {
      method: 'POST',
      body: { baseVersionId: props.baseVersionId ?? versions.value.items[0]?.id ?? null }
    })
    toast.add({ title: t('entries.history.restored'), description: t('entries.history.restoredDescription'), color: 'success' })
    // Pages answer with the new version, entries with the entry.
    emit('restored', restored.meta?.latestVersionId ?? restored.id)
    // The newest version changed, so every comparison is out of date.
    reset()
    await load()
  } catch (error) {
    const api = apiErrorOf(error)
    toast.add({
      title: api?.code === 'CONFLICT' ? t('entries.history.conflict') : t('entries.history.restoreFailed'),
      description: api?.code === 'CONFLICT' ? t('entries.history.conflictDescription') : apiErrorMessage(error),
      color: 'error'
    })
  }
}
</script>

<template>
  <USlideover v-model:open="open" :title="t('entries.history.title')">
    <template #body>
      <ul class="flex flex-col divide-y divide-default">
        <li
          v-for="(version, index) in versions.items"
          :key="version.id"
          class="py-3"
          data-testid="version"
        >
          <div class="flex items-center gap-3">
            <button type="button" class="min-w-0 flex-1 text-left" @click="toggle(version)">
              <p class="text-sm font-medium text-highlighted" :title="new Date(version.createdAt).toLocaleString(locale)">
                {{ timeAgo(version.createdAt) }}
                <span v-if="index === 0" class="font-normal text-muted">{{ t('entries.history.latest') }}</span>
              </p>
              <p class="truncate text-sm text-muted">
                {{ version.authorName ?? t('entries.history.unknownAuthor') }}<template v-if="version.note">
                  · {{ version.note }}
                </template>
              </p>
            </button>
            <UBadge
              v-if="version.id === publishedVersionId"
              color="success"
              variant="subtle"
              :label="t('entries.history.published')"
            />
            <UButton
              v-if="index > 0 && (canRestore ?? can('pages.update'))"
              size="sm"
              color="neutral"
              variant="outline"
              :label="t('entries.history.restore')"
              @click="restore(version)"
            />
          </div>
          <div v-if="expanded === version.id" class="mt-2 flex flex-col gap-3 rounded-md bg-elevated/50 p-2 text-sm">
            <p v-if="previews[version.id] === undefined" class="text-muted">
              {{ t('entries.history.loading') }}
            </p>
            <template v-else>
              <section v-if="comparisons[version.id]" data-testid="version-changes">
                <p class="mb-1 font-medium text-highlighted">
                  {{ t('entries.history.compare') }}
                </p>
                <p v-if="!comparisons[version.id]!.length" class="text-muted">
                  {{ t('entries.history.compareNone') }}
                </p>
                <ul v-else class="flex flex-col gap-2">
                  <li v-for="change in comparisons[version.id]" :key="change.path.join('.')">
                    <span v-if="change.kind === 'field'" class="flex items-start gap-2">
                      <UBadge
                        color="warning"
                        variant="subtle"
                        :label="t('pages.changes.changed')"
                        class="shrink-0"
                      />
                      <span class="font-medium">{{ changeLabel(change) }}</span>
                    </span>
                    <template v-else>
                      <p v-if="change.labels.length" class="mb-1 font-medium">
                        {{ changeLabel(change) }}
                      </p>
                      <BlockChangeList :changes="change.changes" />
                    </template>
                  </li>
                </ul>
              </section>
              <section>
                <p v-if="comparisons[version.id] && previews[version.id]" class="mb-1 font-medium text-highlighted">
                  {{ t('entries.history.blocksInVersion') }}
                </p>
                <ol class="flex flex-col gap-1">
                  <li v-if="previews[version.id] === null" class="text-muted">
                    {{ version.note ?? t('entries.history.savedVersion') }}
                  </li>
                  <li v-else-if="!previews[version.id]!.length" class="text-muted">
                    {{ t('entries.history.noBlocks') }}
                  </li>
                  <li v-for="block in previews[version.id] ?? []" :key="block.id" class="flex items-center gap-2">
                    <UIcon :name="byType.get(block.type)?.icon ?? 'i-lucide-square'" class="size-4 shrink-0 text-muted" />
                    <span class="font-medium">{{ byType.get(block.type)?.label ?? block.type }}</span>
                    <span class="truncate text-muted">{{ summaryOf(block.props) }}</span>
                  </li>
                </ol>
              </section>
            </template>
          </div>
        </li>
      </ul>
      <div v-if="hasMore" class="flex justify-center pt-3">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('entries.history.loadOlder')"
          :loading="loading"
          @click="load(versions.page + 1)"
        />
      </div>
      <UEmpty v-if="!loading && !versions.items.length" icon="i-lucide-history" :description="t('entries.history.empty')" />
    </template>
  </USlideover>
</template>
