<script setup lang="ts">
import type { ReleaseEntry, ReleaseWithItems } from '../../../shared/releases'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'releases.read' })

/**
 * One release (decision 0012): what it publishes and unpublishes, *Publish now* (all or nothing; when an item cannot
 * go live, nothing does and the reasons are shown), a scheduled time, renaming and deleting. Published releases are
 * read-only, as a record.
 */
const route = useRoute()
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()
const { bySlug } = useCollections()

const id = computed(() => String(route.params.id))
const { data: release, error, refresh } = await useFetch<ReleaseWithItems>(() => `/api/releases/${id.value}`)
// An unknown release (or one that failed to load) is the error page, never an empty page. Fatal: in the browser Nuxt
// shows only a fatal error thrown while setting up, and Vue then renders this page without its setup.
if (error.value) throw createError({ statusCode: apiErrorOf(error.value)?.code === 'NOT_FOUND' ? 404 : 500, statusMessage: apiErrorMessage(error.value), fatal: true })
useSeoMeta({ title: () => release.value?.name ?? t('publishing.releases.title') })

const manage = computed(() => can('releases.manage') && release.value?.status === 'open')
const editorUrl = useEditorUrl()
const editorOf = (item: ReleaseEntry) => editorUrl(item.collection, item.entryId)
const kindOf = (collection: string) => bySlug.get(collection)?.labels.singular ?? collection
/** Nothing to do for this item now: already in the state the release wants. */
const settled = (item: ReleaseEntry) => (item.action === 'publish' ? item.status === 'published' && !item.hasUnpublishedChanges : item.status !== 'published')

// ── Publishing ──────────────────────────────────────────────────────────────────────────────────────────────
const publishing = ref(false)
async function publishNow() {
  if (!release.value) return
  const ok = await confirm({
    title: t('publishing.releases.publishTitle', { name: release.value.name }),
    description: t('publishing.releases.publishDescription', { count: release.value.items.length }, release.value.items.length),
    confirmLabel: t('publishing.releases.publishNow')
  })
  if (!ok) return
  publishing.value = true
  try {
    await $fetch(`/api/releases/${id.value}/publish`, { method: 'POST', body: {} })
    toast.add({ title: t('publishing.releases.publishedToast', { name: release.value.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('publishing.releases.publishFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    publishing.value = false
    await refresh()
  }
}

// ── Items ───────────────────────────────────────────────────────────────────────────────────────────────────
const undoToast = useUndoToast()
async function remove(item: ReleaseEntry) {
  try {
    release.value = await $fetch<ReleaseWithItems>(`/api/releases/${id.value}/items/${item.id}`, { method: 'DELETE' })
    // Undo adds it again, as Add to release would: with its current version.
    undoToast(t('publishing.releases.itemRemoved', { title: item.title || t('publishing.releases.missing') }), async () => {
      try {
        release.value = await $fetch<ReleaseWithItems>(`/api/releases/${id.value}/items`, { method: 'POST', body: { collection: item.collection, id: item.entryId, action: item.action } })
      } catch (error) {
        toast.add({ title: t('publishing.releases.addFailed'), description: apiErrorMessage(error), color: 'error' })
      }
    })
  } catch (error) {
    toast.add({ title: t('publishing.releases.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

// ── Name, description, deleting ─────────────────────────────────────────────────────────────────────────────
const editing = ref(false)
const name = ref('')
const description = ref('')
function edit() {
  name.value = release.value?.name ?? ''
  description.value = release.value?.description ?? ''
  editing.value = true
}
async function saveDetails() {
  try {
    await $fetch(`/api/releases/${id.value}`, { method: 'PUT', body: { name: name.value, description: description.value } })
    editing.value = false
    await refresh()
  } catch (error) {
    toast.add({ title: t('publishing.releases.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
async function destroy() {
  if (!release.value) return
  const ok = await confirm({ title: t('publishing.releases.deleteTitle', { name: release.value.name }), description: t('publishing.releases.deleteDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/releases/${id.value}`, { method: 'DELETE' })
    await navigateTo('/releases')
  } catch (error) {
    toast.add({ title: t('publishing.releases.deleteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <UDashboardPanel id="release">
    <template #header>
      <UDashboardNavbar :title="release?.name ?? ''">
        <template #leading>
          <UButton
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            to="/releases"
            :aria-label="t('publishing.releases.back')"
            :title="t('publishing.releases.back')"
          />
        </template>
        <template #right>
          <!-- Core previews (C14): the release as it would publish, on a frontend with a preview route. -->
          <PreviewButton v-if="release && release.status === 'open' && release.items.length && can('content.read')" :target="{ release: release.id }" />
          <template v-if="manage">
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-lucide-pencil"
              :aria-label="t('publishing.releases.edit')"
              :title="t('publishing.releases.edit')"
              @click="edit"
            />
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-lucide-trash-2"
              :aria-label="t('common.actions.delete')"
              :title="t('common.actions.delete')"
              @click="destroy"
            />
            <UButton
              icon="i-lucide-rocket"
              :label="t('publishing.releases.publishNow')"
              :loading="publishing"
              :disabled="!release?.items.length"
              @click="publishNow"
            />
          </template>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage v-if="release">
        <UAlert
          v-if="release.status === 'published'"
          color="success"
          variant="subtle"
          icon="i-lucide-check"
          :title="t('publishing.releases.publishedBy', { name: release.publishedBy?.name ?? '—', when: release.publishedAt ? formatDate(release.publishedAt) : '' })"
        />
        <UAlert
          v-else-if="release.error"
          color="error"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('publishing.releases.failedTitle')"
          data-testid="release-error"
        >
          <template #description>
            <ul class="list-disc ps-4">
              <li v-for="line in release.error.split('\n')" :key="line">
                {{ line }}
              </li>
            </ul>
          </template>
        </UAlert>

        <p v-if="release.description" class="text-sm">
          {{ release.description }}
        </p>

        <section class="flex flex-col gap-3">
          <h2 class="font-semibold text-highlighted">
            {{ t('publishing.releases.contents') }}
          </h2>
          <p v-if="!release.items.length" class="text-sm text-muted">
            {{ t('publishing.releases.empty') }}
          </p>
          <ul v-else class="flex flex-col divide-y divide-default rounded-xl text-sm ring ring-default" data-testid="release-items">
            <li v-for="item in release.items" :key="item.id" class="flex flex-wrap items-center gap-2 px-3 py-2">
              <UIcon :name="item.action === 'publish' ? 'i-lucide-upload' : 'i-lucide-eye-off'" class="size-4 shrink-0 text-muted" />
              <NuxtLink v-if="item.status !== 'missing'" :to="editorOf(item)" class="font-medium text-highlighted hover:underline">
                {{ item.title || '—' }}
              </NuxtLink>
              <span v-else class="font-medium text-error">{{ t('publishing.releases.missing') }}</span>
              <span class="text-xs text-muted">{{ kindOf(item.collection) }}</span>
              <UBadge
                color="neutral"
                variant="subtle"
                size="sm"
                :label="item.action === 'publish' ? t('publishing.releases.willPublish') : t('publishing.releases.willUnpublish')"
              />
              <span v-if="item.status !== 'missing' && settled(item) && release.status === 'open'" class="text-xs text-dimmed">
                {{ t('publishing.releases.nothingToDo') }}
              </span>
              <span v-if="item.hasNewerEdits && release.status === 'open'" class="text-xs text-warning" data-testid="release-item-newer">
                {{ t('publishing.releases.newer') }}
              </span>
              <UButton
                v-if="manage"
                class="ms-auto"
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-lucide-x"
                :aria-label="t('publishing.releases.remove', { title: item.title })"
                :title="t('publishing.releases.remove', { title: item.title })"
                @click="remove(item)"
              />
            </li>
          </ul>
        </section>

        <PublishSchedule v-if="manage" inline :target="{ type: 'release', id: release.id }" />
      </AdminPage>

      <UModal v-model:open="editing" :title="t('publishing.releases.edit')">
        <template #body>
          <div class="flex flex-col gap-3">
            <UFormField :label="t('publishing.releases.name')" name="name" required>
              <UInput v-model="name" class="w-full" />
            </UFormField>
            <UFormField :label="t('publishing.releases.description')" name="description">
              <UTextarea v-model="description" :rows="2" class="w-full" />
            </UFormField>
          </div>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('common.actions.cancel')"
              @click="editing = false"
            />
            <UButton :label="t('common.actions.save')" :disabled="!name.trim()" @click="saveDetails" />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
