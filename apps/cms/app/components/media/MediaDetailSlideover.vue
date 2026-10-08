<script setup lang="ts">
import type { FocalPoint, Media, MediaUsage } from '@shadecms/shade/schema'

/**
 * Media details: preview with focal point, alt text, display name, usage, delete.
 * Saves only changed fields (AI users can only change alt text; the server enforces it). Deleting an item
 * that is still used shows where, from the server's 409.
 */
const props = defineProps<{ media: Media | null }>()
const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  updated: [media: Media]
  deleted: [id: string]
}>()

const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const { bySlug } = useCollections()
const { user } = useSession()
/** AI users may only change alt text. */
const altOnly = computed(() => user.value?.role === 'ai')

const alt = ref('')
const filename = ref('')
const focal = ref<FocalPoint | null>(null)
const usage = ref<MediaUsage[]>([])
const usageLoading = ref(false)
const saving = ref(false)

watch(() => props.media, async (media) => {
  alt.value = media?.alt ?? ''
  filename.value = media?.filename ?? ''
  focal.value = media?.focal ?? null
  usage.value = []
  if (!media) return
  usageLoading.value = true
  try {
    usage.value = await $fetch<MediaUsage[]>(`/api/media/${media.id}/usage`)
  } catch {
    usage.value = []
  } finally {
    usageLoading.value = false
  }
}, { immediate: true })

const changes = computed(() => {
  const media = props.media
  if (!media) return {}
  const out: { alt?: string, filename?: string, focal?: FocalPoint | null } = {}
  if (alt.value.trim() !== media.alt) out.alt = alt.value.trim()
  if (filename.value.trim() && filename.value.trim() !== media.filename) out.filename = filename.value.trim()
  if (JSON.stringify(focal.value) !== JSON.stringify(media.focal)) out.focal = focal.value
  return out
})
const dirty = computed(() => Object.keys(changes.value).length > 0)

async function save() {
  const media = props.media
  if (!media || !dirty.value || saving.value) return
  saving.value = true
  try {
    const updated = await $fetch<Media>(`/api/media/${media.id}`, { method: 'PATCH', body: changes.value })
    emit('updated', updated)
    toast.add({ title: 'Saved', color: 'success' })
  } catch (error) {
    toast.add({ title: 'Could not save', description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function remove() {
  const media = props.media
  if (!media) return
  const ok = await confirm({
    title: `Delete "${media.filename}"?`,
    description: 'The file and all its sizes are removed. This cannot be undone.',
    confirmLabel: 'Delete',
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/media/${media.id}`, { method: 'DELETE' })
    toast.add({ title: 'Deleted', color: 'success' })
    emit('deleted', media.id)
  } catch (error) {
    toast.add({ title: 'Could not delete', description: apiErrorMessage(error), color: 'error' })
  }
}

/** Where to edit the content that uses this item. */
function usageLink(use: MediaUsage): string {
  if (use.kind === 'settings') return '/settings'
  if (use.collection === 'pages') return `/pages/${use.id}`
  return bySlug.get(use.collection!)?.singleton ? `/collections/${use.collection}/singleton` : `/collections/${use.collection}/${use.id}`
}

const usageLabel = (use: MediaUsage) => (use.in.includes('latest') ? (use.in.includes('published') ? 'live and draft' : 'draft') : 'live only')

defineShortcuts({
  meta_s: {
    usingInput: true,
    handler: () => {
      if (open.value && dirty.value && can('media.update')) void save()
    }
  }
})
</script>

<template>
  <USlideover v-model:open="open" :title="media?.filename ?? 'Media'" :ui="{ content: 'max-w-lg' }">
    <template #body>
      <div v-if="media" class="flex flex-col gap-6">
        <div class="flex flex-col gap-2">
          <MediaFocalPointPicker
            v-model="focal"
            :src="thumbnailUrl(media, 960)"
            :alt="alt"
            :disabled="!can('media.update') || altOnly"
          />
          <p class="text-xs text-muted">
            Click the image to set the focal point: the part that stays visible when the image is cropped.
          </p>
        </div>

        <UFormField
          label="Alt text"
          name="alt"
          help="Describe the image for people who can't see it. Required before publishing a page that uses it."
        >
          <UTextarea
            v-model="alt"
            :rows="3"
            :maxlength="300"
            class="w-full"
            :disabled="!can('media.update')"
          />
        </UFormField>

        <UFormField label="Name" name="filename" help="Only shown in the media library.">
          <UInput
            v-model="filename"
            :maxlength="200"
            class="w-full"
            :disabled="!can('media.update') || altOnly"
          />
        </UFormField>

        <dl class="grid grid-cols-[6rem_1fr] gap-1 text-sm">
          <dt class="text-muted">
            Size
          </dt>
          <dd>{{ media.width }} × {{ media.height }} · {{ Math.round(media.size / 1024) }} KB</dd>
          <dt class="text-muted">
            Type
          </dt>
          <dd>{{ media.mime }} · {{ media.variants.length }} generated sizes</dd>
          <dt class="text-muted">
            Uploaded
          </dt>
          <dd>{{ timeAgo(media.createdAt) }}</dd>
          <dt class="text-muted">
            Original
          </dt>
          <dd>
            <ULink :to="media.url" target="_blank" class="text-primary">
              Open in new tab
            </ULink>
          </dd>
        </dl>

        <div>
          <p class="mb-2 text-sm font-medium">
            Used in
          </p>
          <USkeleton v-if="usageLoading" class="h-5 w-40" />
          <ul v-else-if="usage.length" class="flex flex-col gap-1 text-sm">
            <li v-for="use in usage" :key="`${use.kind}:${use.collection}:${use.id}`">
              <ULink :to="usageLink(use)" class="text-primary">
                {{ use.title }}
              </ULink>
              <span class="text-muted"> · {{ use.locations.join(', ') }} · {{ usageLabel(use) }}</span>
            </li>
          </ul>
          <p v-else class="text-sm text-muted">
            Not used anywhere.
          </p>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-between">
        <UButton
          v-if="can('media.delete')"
          color="error"
          variant="ghost"
          icon="i-lucide-trash"
          label="Delete"
          @click="remove"
        />
        <UButton
          v-if="can('media.update')"
          label="Save"
          class="ms-auto"
          :loading="saving"
          :disabled="!dirty"
          @click="save"
        />
      </div>
    </template>
  </USlideover>
</template>
