<script setup lang="ts">
import type { Paginated } from '../../../../kernel/common'
import type { FieldChange, ValueChange } from '../../shared/diff'

/** What an entry's history returns (`EntryVersionSummary`). */
interface VersionSummary {
  id: string
  note: string | null
  authorName: string | null
  createdAt: string
}

/**
 * Version history slide-over for collection entries: newest first, an outline of what each version's json fields hold
 * (as the plugins checking them describe it, when they do) and "Restore", which copies that version into a new one
 * (history is never rewritten). Uses the editor's `baseVersionId` for the conflict guard; without it, the newest
 * version in the list.
 *
 * Opening an older version also compares it with the newest one ("changes since this version"), field by field on the
 * server (`compareEntryVersions`). Versions are compared in `language`, the language being edited, so translated text
 * is compared too.
 */
const props = defineProps<{
  /** API path of the entry, e.g. `/api/collections/team-members/<id>`. */
  basePath: string
  publishedVersionId: string | null
  baseVersionId?: string | null
  /** Whether the editor may restore (the collection's update permission). */
  canRestore: boolean
  /** The language being edited; null or missing for the default language. */
  language?: string | null
  /**
   * Runs before a restore, after the confirmation: the entry editor warns about unsaved changes. False stops the
   * restore.
   */
  beforeRestore?: () => Promise<boolean>
}>()

const base = computed(() => props.basePath)

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  restored: [versionId: string]
}>()

const { t, locale } = useI18n()
const toast = useToast()
const confirm = useConfirm()

const perPage = 20
const versions = ref<Paginated<VersionSummary>>({ items: [], total: 0, page: 1, perPage })

const { busy: loading, run: load } = useApiAction(async (page = 1) => {
  const result = await $fetch<Paginated<VersionSummary>>(`${base.value}/versions`, { query: { page, perPage } })
  versions.value = page === 1 ? result : { ...result, items: [...versions.value.items, ...result.items] }
}, { failed: 'entries.history.loadFailed' })

watch(open, (isOpen) => {
  if (!isOpen) return
  reset()
  void load()
})

const hasMore = computed(() => versions.value.items.length < versions.value.total)

// An opened version: what its json fields hold as an outline (everything in them, compared with an empty entry) and,
// for older versions, what changed since. Versions never change, so loaded ones are kept while the panel is open.
const expanded = ref<string | null>(null)
const previews = ref<Record<string, ValueChange[] | null>>({})
const comparisons = ref<Record<string, FieldChange[]>>({})

function reset() {
  expanded.value = null
  previews.value = {}
  comparisons.value = {}
}

/** What changed from `since` (none: an empty entry) to the version `id`, field by field. */
function changesOf(id: string, since?: string): Promise<FieldChange[]> {
  return $fetch<FieldChange[]>(`${base.value}/versions/${id}/changes`, { query: { ...(since ? { since } : {}), ...(props.language ? { locale: props.language } : {}) } })
}

/** A version's outline: the parts its json fields hold; null when none of them is described. */
function outlineOf(changes: FieldChange[]): ValueChange[] | null {
  const values = changes.flatMap(change => (change.kind === 'value' ? change.changes : []))
  return values.length ? values : null
}

async function toggle(version: VersionSummary) {
  expanded.value = expanded.value === version.id ? null : version.id
  if (!expanded.value || previews.value[version.id] !== undefined) return
  const latest = versions.value.items[0]
  try {
    const [held, since] = await Promise.all([
      changesOf(version.id),
      latest && latest.id !== version.id ? changesOf(latest.id, version.id) : null
    ])
    if (since) comparisons.value[version.id] = since
    previews.value[version.id] = outlineOf(held)
  } catch (error) {
    toast.add({ title: t('entries.history.versionLoadFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** An outlined part as its plugin names it (decision 0029: by its key when the admin has it). */
const labelOf = (part: ValueChange) => keyedServerMessage(part.label.message, part.label)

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
              v-if="index > 0 && canRestore"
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
                <FieldChangeList v-else :changes="comparisons[version.id]!" />
              </section>
              <section>
                <p v-if="comparisons[version.id] && previews[version.id]" class="mb-1 font-medium text-highlighted">
                  {{ t('entries.history.nodesInVersion') }}
                </p>
                <ol class="flex flex-col gap-1">
                  <li v-if="previews[version.id] === null" class="text-muted">
                    {{ version.note ?? t('entries.history.savedVersion') }}
                  </li>
                  <li v-for="(part, at) in previews[version.id] ?? []" :key="at" class="flex items-center gap-2">
                    <span class="font-medium">{{ labelOf(part) }}</span>
                    <span v-if="part.excerpt" class="truncate text-muted">{{ part.excerpt }}</span>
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
