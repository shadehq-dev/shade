<script setup lang="ts">
import { buildEntrySchema } from '../../../../shared'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Entry } from '../../../../shared/entries'
import type { ValidationIssue } from '../../../../../../platform/common'

/**
 * Generic edit screen for an entry: `new`, an entry id, or `singleton`.
 * - Load: `new` → field defaults; `singleton` → GET /api/collections/:slug/singleton; else GET …/:id.
 * - Save: `new` → POST, then the URL becomes the new id; otherwise PUT …/:id { data, baseVersionId }. A 409 means
 *   someone else saved in between: the editor can reload their version or keep editing.
 * - Publish / unpublish / delete per can(); version history; unsaved-changes guard; Ctrl+S saves.
 */
const route = useRoute()
const { bySlug } = useCollections()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()

const collection = computed(() => bySlug.get(String(route.params.slug)))
if (!collection.value) throw createError({ statusCode: 404, statusMessage: 'Unknown collection' })
const slug = collection.value.slug

const id = computed(() => String(route.params.id))
const isNew = computed(() => id.value === 'new')
const isSingleton = computed(() => !!collection.value?.singleton)
const drafts = computed(() => collection.value?.drafts !== false)

const entry = ref<Entry | null>(null)
const data = ref<Record<string, unknown>>({})
const dirty = ref(false)
const issues = ref<ValidationIssue[]>([])
const saving = ref(false)
const historyOpen = ref(false)

useSeoMeta({ title: () => isNew.value ? `New ${collection.value?.labels.singular}` : collection.value?.labels.singular ?? 'Entry' })

const verb = (v: 'update' | 'publish' | 'delete' | 'create') => can(`collections.${slug}.${v}` as never)

const entryPath = computed(() => `/api/collections/${slug}/${entry.value?.id ?? (isSingleton.value ? '1' : id.value)}`)
const titleField = computed(() => collection.value?.titleField ?? collection.value?.fields.find(field => field.kind === 'text')?.name)
const title = computed(() => {
  if (isNew.value) return `New ${collection.value?.labels.singular.toLowerCase()}`
  const value = titleField.value ? data.value[titleField.value] : null
  return typeof value === 'string' && value.trim() ? value : collection.value?.labels.singular ?? 'Entry'
})

async function load() {
  issues.value = []
  if (isNew.value) {
    entry.value = null
    data.value = buildEntrySchema(collection.value!, 'draft').parse({}) as Record<string, unknown>
  } else {
    const path = isSingleton.value ? `/api/collections/${slug}/singleton` : `/api/collections/${slug}/${id.value}`
    let loaded: Entry
    try {
      loaded = await $fetch<Entry>(path)
    } catch (error) {
      throw createError({ statusCode: apiErrorOf(error)?.code === 'NOT_FOUND' ? 404 : 500, statusMessage: apiErrorMessage(error) })
    }
    // Clone the plain response: `entry` is reactive, and structuredClone cannot copy proxies.
    data.value = structuredClone(loaded.data)
    entry.value = loaded
  }
  dirty.value = false
}
await load()
watch(id, () => load())

function onChange(value: Record<string, unknown>) {
  data.value = value
  dirty.value = true
}

useUnsavedGuard(dirty)

/** Shows issues next to their fields, or a toast for everything else. Returns true when it was a conflict. */
async function handleSaveError(error: unknown, action: string): Promise<void> {
  const api = apiErrorOf(error)
  if (api?.code === 'CONFLICT' && /changed by someone else/.test(api.message)) {
    const reload = await confirm({
      title: 'Someone else saved this entry',
      description: 'Reload their version (your unsaved changes are lost), or keep editing and copy your changes over first.',
      confirmLabel: 'Reload their version',
      danger: true
    })
    if (reload) {
      dirty.value = false
      await load()
    }
    return
  }
  if (api?.issues?.length) {
    issues.value = [...api.issues]
    toast.add({ title: `Could not ${action}`, description: 'Check the highlighted fields.', color: 'error' })
    return
  }
  toast.add({ title: `Could not ${action}`, description: apiErrorMessage(error), color: 'error' })
}

async function save(): Promise<boolean> {
  if (saving.value) return false
  saving.value = true
  issues.value = []
  try {
    if (isNew.value) {
      const created = await $fetch<Entry>(`/api/collections/${slug}`, { method: 'POST', body: { data: data.value } })
      dirty.value = false
      toast.add({ title: drafts.value ? 'Draft saved' : 'Saved', color: 'success' })
      await navigateTo(`/collections/${slug}/${created.id}`, { replace: true })
      return true
    }
    const saved = await $fetch<Entry>(entryPath.value, {
      method: 'PUT',
      body: { data: data.value, baseVersionId: entry.value?.meta.latestVersionId ?? null }
    })
    data.value = structuredClone(saved.data)
    entry.value = saved
    dirty.value = false
    toast.add({ title: drafts.value ? 'Draft saved' : 'Saved', color: 'success' })
    return true
  } catch (error) {
    await handleSaveError(error, 'save')
    return false
  } finally {
    saving.value = false
  }
}

async function publish() {
  if (dirty.value && !(await save())) return
  if (isNew.value) return
  try {
    entry.value = await $fetch<Entry>(`${entryPath.value}/publish`, { method: 'POST', body: {} })
    toast.add({ title: 'Published', description: collection.value?.publicApi ? 'The site will rebuild.' : undefined, color: 'success' })
  } catch (error) {
    await handleSaveError(error, 'publish')
  }
}

async function unpublish() {
  const ok = await confirm({ title: `Unpublish this ${collection.value?.labels.singular.toLowerCase()}?`, confirmLabel: 'Unpublish' })
  if (!ok) return
  try {
    entry.value = await $fetch<Entry>(`${entryPath.value}/unpublish`, { method: 'POST' })
    toast.add({ title: 'Unpublished', color: 'success' })
  } catch (error) {
    toast.add({ title: 'Could not unpublish', description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove() {
  const ok = await confirm({
    title: `Delete "${title.value}"?`,
    description: 'The entry and its whole history are deleted. This cannot be undone.',
    confirmLabel: 'Delete',
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(entryPath.value, { method: 'DELETE' })
    dirty.value = false
    toast.add({ title: 'Deleted', color: 'success' })
    await navigateTo(`/collections/${slug}`)
  } catch (error) {
    toast.add({ title: 'Could not delete', description: apiErrorMessage(error), color: 'error' })
  }
}

async function onRestored() {
  dirty.value = false
  await load()
}

defineShortcuts({
  meta_s: {
    usingInput: true,
    handler: () => {
      if (dirty.value && verb(isNew.value ? 'create' : 'update')) void save()
    }
  }
})

const moreActions = computed<DropdownMenuItem[]>(() => [
  ...(drafts.value && !isNew.value && entry.value?.meta.latestVersionId
    ? [{ label: 'History', icon: 'i-lucide-history', onSelect: () => { historyOpen.value = true } }]
    : []),
  ...(drafts.value && entry.value?.meta.status === 'published' && verb('publish')
    ? [{ label: 'Unpublish', icon: 'i-lucide-eye-off', onSelect: unpublish }]
    : []),
  ...(!isNew.value && !isSingleton.value && verb('delete')
    ? [{ type: 'separator' as const }, { label: 'Delete', icon: 'i-lucide-trash', color: 'error' as const, onSelect: remove }]
    : [])
])
</script>

<template>
  <UDashboardPanel :id="`entry-${collection?.slug}-${id}`">
    <template #header>
      <UDashboardNavbar :title="title">
        <template #leading>
          <UButton
            v-if="!collection?.singleton"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            :to="`/collections/${collection?.slug}`"
            aria-label="Back"
          />
          <UDashboardSidebarCollapse v-else />
        </template>
        <template #right>
          <UBadge
            v-if="dirty"
            color="warning"
            variant="subtle"
            label="Unsaved"
          />
          <UBadge
            v-else-if="drafts && entry?.meta.status === 'published' && entry.meta.hasUnpublishedChanges"
            color="neutral"
            variant="subtle"
            label="Unpublished changes"
          />
          <UBadge
            v-else-if="drafts && entry"
            :color="entry.meta.status === 'published' ? 'success' : 'neutral'"
            variant="subtle"
            class="capitalize"
            :label="entry.meta.status"
          />
          <UButton
            color="neutral"
            variant="outline"
            :label="drafts ? 'Save draft' : 'Save'"
            :loading="saving"
            :disabled="!dirty || !verb(isNew ? 'create' : 'update')"
            @click="save"
          />
          <UButton
            v-if="drafts && verb('publish')"
            label="Publish"
            icon="i-lucide-upload"
            :disabled="isNew && !dirty"
            @click="publish"
          />
          <UDropdownMenu v-if="moreActions.length" :items="moreActions" :content="{ align: 'end' }">
            <UButton
              icon="i-lucide-ellipsis-vertical"
              color="neutral"
              variant="ghost"
              aria-label="More actions"
            />
          </UDropdownMenu>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-2xl">
        <EntryForm
          v-if="collection"
          :collection="collection"
          :model-value="data"
          :issues="issues"
          :disabled="!verb(isNew ? 'create' : 'update')"
          @update:model-value="onChange"
        />
      </div>
      <EditorVersionHistory
        v-if="entry && drafts"
        v-model:open="historyOpen"
        :base-path="entryPath"
        :published-version-id="entry.meta.publishedVersionId"
        :base-version-id="entry.meta.latestVersionId"
        :can-restore="verb('update')"
        @restored="onRestored"
      />
    </template>
  </UDashboardPanel>
</template>
