<script setup lang="ts">
import type { Release, ReleaseItemAction, ReleaseMembership, ReleaseWithItems } from '../../shared/releases'

/**
 * Releases from the editor (decision 0038): *Add to release* (an open one, or a new one by name; to publish or to
 * unpublish), or, when the page or entry is in one, which, with a link and *Remove from release*.
 * - `block`: a full-width button for the page editor's Inspector; otherwise an icon button for the entry editor's bar.
 */
const props = defineProps<{ collection: string, id: string, block?: boolean }>()

const { t } = useI18n()
const toast = useToast()
const key = computed(() => `releases:${props.collection}:${props.id}`)
const { data: membership, refresh } = await useFetch<ReleaseMembership | null>('/api/releases/for', {
  key: key.value,
  query: computed(() => ({ collection: props.collection, id: props.id })),
  default: () => null
})

const open = ref(false)
const releases = ref<Release[]>([])
const NEW = '__new__'
const choice = ref<string>(NEW)
const newName = ref('')
const action = ref<ReleaseItemAction>('publish')
const busy = ref(false)
const choices = computed(() => [
  ...releases.value.map(release => ({ label: release.name, value: release.id })),
  { label: t('publishing.releases.newOne'), value: NEW }
])
const actions = computed(() => [
  { label: t('publishing.releases.willPublish'), value: 'publish' },
  { label: t('publishing.releases.willUnpublish'), value: 'unpublish' }
])
const label = computed(() => (membership.value ? t('publishing.releases.inRelease', { name: membership.value.release.name }) : t('publishing.releases.add')))

watch(open, async (value) => {
  if (!value || membership.value) return
  releases.value = await $fetch<Release[]>('/api/releases', { query: { status: 'open' } }).catch(() => [])
  choice.value = releases.value[0]?.id ?? NEW
  newName.value = ''
  action.value = 'publish'
})

async function add() {
  busy.value = true
  try {
    const releaseId = choice.value === NEW
      ? (await $fetch<Release>('/api/releases', { method: 'POST', body: { name: newName.value } })).id
      : choice.value
    const release = await $fetch<ReleaseWithItems>(`/api/releases/${releaseId}/items`, { method: 'POST', body: { collection: props.collection, id: props.id, action: action.value } })
    toast.add({ title: t('publishing.releases.added', { name: release.name }), color: 'success' })
    open.value = false
    await refresh()
  } catch (error) {
    toast.add({ title: t('publishing.releases.addFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}

async function removeFromRelease() {
  if (!membership.value) return
  try {
    await $fetch(`/api/releases/${membership.value.release.id}/items/${membership.value.item.id}`, { method: 'DELETE' })
    open.value = false
    await refresh()
  } catch (error) {
    toast.add({ title: t('publishing.releases.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <UButton
    v-if="block"
    color="neutral"
    variant="outline"
    icon="i-lucide-package"
    block
    :label="label"
    data-testid="release-add"
    @click="open = true"
  />
  <UTooltip v-else :text="label">
    <UChip :show="!!membership" size="3xl">
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-package"
        :aria-label="label"
        data-testid="release-add"
        @click="open = true"
      />
    </UChip>
  </UTooltip>

  <UModal v-model:open="open" :title="membership ? label : t('publishing.releases.add')">
    <template #body>
      <div v-if="membership" class="flex flex-col gap-3 text-sm">
        <p>
          {{ membership.item.action === 'publish' ? t('publishing.releases.memberPublish') : t('publishing.releases.memberUnpublish') }}
        </p>
        <UButton
          class="self-start"
          color="neutral"
          variant="outline"
          icon="i-lucide-external-link"
          :to="`/releases/${membership.release.id}`"
          :label="t('publishing.releases.openRelease')"
        />
      </div>
      <div v-else class="flex flex-col gap-3 text-sm">
        <p class="text-muted">
          {{ t('publishing.releases.addHelp') }}
        </p>
        <UFormField :label="t('publishing.releases.release')" name="release">
          <USelect v-model="choice" :items="choices" class="w-full" />
        </UFormField>
        <UFormField
          v-if="choice === NEW"
          :label="t('publishing.releases.name')"
          name="name"
          required
        >
          <UInput v-model="newName" class="w-full" :placeholder="t('publishing.releases.namePlaceholder')" />
        </UFormField>
        <UFormField :label="t('publishing.releases.action')" name="action">
          <USelect v-model="action" :items="actions" class="w-full" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          @click="open = false"
        />
        <UButton
          v-if="membership"
          color="error"
          variant="soft"
          :label="t('publishing.releases.removeFromRelease')"
          @click="removeFromRelease"
        />
        <UButton
          v-else
          icon="i-lucide-package-plus"
          :label="t('publishing.releases.add')"
          :loading="busy"
          :disabled="choice === NEW && !newName.trim()"
          @click="add"
        />
      </div>
    </template>
  </UModal>
</template>
