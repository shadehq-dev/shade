<script setup lang="ts">
import type { CropMediaInput, FocalPoint, Media, MediaUsage } from '../../shared/media'
import { isImageMime, uploadAccept } from '../../shared/media'

/**
 * Media details: preview with focal point, alt text (also in the site's other languages), display name, usage, delete.
 * Saves only changed fields (AI users can only change alt text; the server enforces it). Deleting an item
 * that is still used shows where, from the server's 409.
 */
const props = defineProps<{ media: Media | null }>()
const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  updated: [media: Media]
  deleted: [id: string]
}>()

const { t } = useI18n()
const can = useCan()
/** What a replacement may be: a file of the same kind (an image for an image, a video for a video, a PDF for a PDF). */
const replaceAccept = (mime: string) => uploadAccept([/^(image|video|audio)\//.test(mime) ? `${mime.split('/')[0]}/*` : mime])
const toast = useToast()
const confirm = useConfirm()
const { user } = useSession()
/** AI accounts may only change alt text. */
const altOnly = computed(() => user.value?.role === 'ai')
const { languages, load: loadLanguages, nameOf } = useLanguages()
void loadLanguages().catch(() => null)

const alt = ref('')
/** Alt text per other language, by code. */
const altIn = ref<Record<string, string>>({})
const filename = ref('')
const focal = ref<FocalPoint | null>(null)
const usage = ref<MediaUsage[]>([])
const usageLoading = ref(false)
/** A failed usage load: shown with a retry, never as "Not used anywhere". */
const usageError = ref<unknown>(null)
const saving = ref(false)

/** Where the item is used. An answer that comes after another item was opened is dropped. */
async function loadUsage(id: string) {
  usageLoading.value = true
  usageError.value = null
  try {
    const found = await $fetch<MediaUsage[]>(`/api/media/${id}/usage`)
    if (props.media?.id === id) usage.value = found
  } catch (error) {
    if (props.media?.id === id) usageError.value = error
  } finally {
    if (props.media?.id === id) usageLoading.value = false
  }
}

watch(() => props.media, async (media) => {
  alt.value = media?.alt ?? ''
  altIn.value = Object.fromEntries(Object.entries(media?.translations ?? {}).map(([code, text]) => [code, text.alt]))
  filename.value = media?.filename ?? ''
  focal.value = media?.focal ?? null
  usage.value = []
  usageError.value = null
  if (!media) return
  await loadUsage(media.id)
}, { immediate: true })

const changes = computed(() => {
  const media = props.media
  if (!media) return {}
  const out: { alt?: string, translations?: Record<string, { alt: string }>, filename?: string, focal?: FocalPoint | null } = {}
  if (alt.value.trim() !== media.alt) out.alt = alt.value.trim()
  const translations = Object.fromEntries((languages.value?.others ?? [])
    .map(other => [other.code, { alt: (altIn.value[other.code] ?? '').trim() }] as const)
    .filter(([code, text]) => text.alt !== (media.translations[code]?.alt ?? '')))
  if (Object.keys(translations).length) out.translations = translations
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
    toast.add({ title: t('media.detail.saved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('media.detail.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

/** Cropping: the cropper replaces the focal point picker until it is done. */
const cropping = ref(false)
const cropBusy = ref(false)
watch(() => props.media?.id, () => {
  cropping.value = false
})
async function crop(rect: CropMediaInput) {
  const media = props.media
  if (!media) return
  cropBusy.value = true
  try {
    const updated = await $fetch<Media>(`/api/media/${media.id}/crop`, { method: 'POST', body: rect })
    toast.add({ title: t('media.crop.done'), color: 'success' })
    cropping.value = false
    emit('updated', updated)
  } catch (error) {
    toast.add({ title: t('media.crop.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    cropBusy.value = false
  }
}

/** Replaces the file in place: everything that uses this item shows the new file, with the same alt text. */
const replaceInput = useTemplateRef<HTMLInputElement>('replaceInput')
const replacing = ref(false)
async function replace(files: FileList | null) {
  const media = props.media
  const file = files?.[0]
  if (!media || !file) return
  replacing.value = true
  try {
    const body = new FormData()
    body.append('file', file)
    const updated = await $fetch<Media>(`/api/media/${media.id}/replace`, { method: 'POST', body })
    toast.add({ title: t('media.detail.replaced'), color: 'success' })
    emit('updated', updated)
  } catch (error) {
    toast.add({ title: t('media.detail.replaceFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    replacing.value = false
    if (replaceInput.value) replaceInput.value.value = ''
  }
}

async function remove() {
  const media = props.media
  if (!media) return
  const ok = await confirm({
    title: t('media.detail.deleteConfirm.title', { name: media.filename }),
    description: t('media.detail.deleteConfirm.description'),
    confirmLabel: t('common.actions.delete'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/media/${media.id}`, { method: 'DELETE' })
    toast.add({ title: t('media.detail.deleted'), color: 'success' })
    emit('deleted', media.id)
  } catch (error) {
    toast.add({ title: t('media.detail.deleteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const editorUrl = useEditorUrl()

/** Where to edit the content that uses this item. */
function usageLink(use: MediaUsage): string {
  if (use.kind === 'settings') return '/settings'
  if (use.kind === 'plugin') return `/plugins`
  return editorUrl(use.collection!, use.id!)
}

const usageLabel = (use: MediaUsage) => (use.in.includes('latest') ? (use.in.includes('published') ? t('media.detail.usage.liveAndDraft') : t('media.detail.usage.draft')) : t('media.detail.usage.liveOnly'))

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
  <USlideover v-model:open="open" :title="media?.filename ?? t('media.title')" :ui="{ content: 'max-w-lg' }">
    <template #body>
      <div v-if="media" class="flex flex-col gap-6">
        <div v-if="!isImageMime(media.mime)" class="flex flex-col items-start gap-3 rounded-md bg-elevated p-4">
          <MediaThumb :media="media" mode="detail" />
          <UButton
            :to="media.url"
            external
            target="_blank"
            :label="t('media.detail.openDocument')"
            color="neutral"
            variant="outline"
            icon="i-lucide-external-link"
          />
        </div>
        <MediaCropper
          v-else-if="cropping"
          :src="media.url"
          :alt="alt"
          :busy="cropBusy"
          @crop="crop"
          @cancel="cropping = false"
        />
        <div v-else class="flex flex-col gap-2">
          <MediaFocalPointPicker
            v-model="focal"
            :src="thumbnailUrl(media, 960)"
            :alt="alt"
            :disabled="!can('media.update') || altOnly"
          />
          <p class="text-xs text-muted">
            {{ t('media.detail.focalHelp') }}
          </p>
          <UButton
            v-if="can('media.update') && !altOnly && media.mime !== 'image/gif' && media.mime !== 'image/svg+xml'"
            :label="t('media.crop.open')"
            icon="i-lucide-crop"
            color="neutral"
            variant="outline"
            class="self-start"
            @click="cropping = true"
          />
        </div>

        <UFormField
          v-if="isImageMime(media.mime)"
          :label="t('media.altText')"
          name="alt"
          :help="t('media.detail.altText.help')"
        >
          <UTextarea
            v-model="alt"
            :rows="3"
            :maxlength="300"
            class="w-full"
            :disabled="!can('media.update')"
          />
        </UFormField>

        <UFormField
          v-for="other in isImageMime(media.mime) ? languages?.others ?? [] : []"
          :key="other.code"
          :label="t('media.detail.altText.inLanguage', { language: nameOf(other.code) })"
          :name="`translations.${other.code}`"
          :help="t('media.detail.altText.fallback', { language: nameOf(languages!.default) })"
        >
          <UTextarea
            v-model="altIn[other.code]"
            :rows="2"
            :maxlength="300"
            class="w-full"
            :disabled="!can('media.update')"
          />
        </UFormField>

        <UFormField :label="t('media.detail.name.label')" name="filename" :help="t('media.detail.name.help')">
          <UInput
            v-model="filename"
            :maxlength="200"
            class="w-full"
            :disabled="!can('media.update') || altOnly"
          />
        </UFormField>

        <dl class="grid grid-cols-[6rem_1fr] gap-1 text-sm">
          <dt class="text-muted">
            {{ t('media.detail.size') }}
          </dt>
          <!-- A document has no pixels or generated sizes: only its file size and type. -->
          <dd v-if="isImageMime(media.mime)">
            {{ t('media.detail.sizeValue', { width: media.width, height: media.height, kb: Math.round(media.size / 1024) }) }}
          </dd>
          <dd v-else>
            {{ t('media.detail.fileSizeValue', { kb: Math.round(media.size / 1024) }) }}
          </dd>
          <dt class="text-muted">
            {{ t('media.detail.type') }}
          </dt>
          <dd>{{ isImageMime(media.mime) ? t('media.detail.typeValue', { mime: media.mime, count: media.variants.length }) : t('media.detail.fileTypeValue', { mime: media.mime }) }}</dd>
          <dt class="text-muted">
            {{ t('media.detail.uploaded') }}
          </dt>
          <dd>{{ formatDate(media.createdAt) }}</dd>
          <dt class="text-muted">
            {{ t('media.detail.original') }}
          </dt>
          <dd>
            <ULink :to="media.url" target="_blank" class="text-primary">
              {{ t('media.detail.openInNewTab') }}
            </ULink>
          </dd>
        </dl>

        <div>
          <p class="mb-2 text-sm font-medium">
            {{ t('media.detail.usedIn') }}
          </p>
          <USkeleton v-if="usageLoading" class="h-5 w-40" />
          <ListError v-else-if="usageError" :error="usageError" @retry="media && loadUsage(media.id)" />
          <ul v-else-if="usage.length" class="flex flex-col gap-1 text-sm">
            <li v-for="use in usage" :key="`${use.kind}:${use.collection}:${use.id}`">
              <ULink :to="usageLink(use)" class="text-primary">
                {{ use.title }}
              </ULink>
              <span class="text-muted"> · {{ use.locations.join(', ') }} · {{ usageLabel(use) }}</span>
            </li>
          </ul>
          <p v-else class="text-sm text-muted">
            {{ t('media.detail.notUsed') }}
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
          :label="t('common.actions.delete')"
          @click="remove"
        />
        <template v-if="can('media.update') && can('media.upload')">
          <input
            ref="replaceInput"
            type="file"
            class="sr-only"
            :accept="media ? replaceAccept(media.mime) : ''"
            :aria-label="t('media.detail.replace')"
            data-testid="media-replace-input"
            @change="replace(($event.target as HTMLInputElement).files)"
          >
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-replace"
            :label="t('media.detail.replace')"
            :loading="replacing"
            class="ms-auto"
            @click="replaceInput?.click()"
          />
        </template>
        <UButton
          v-if="can('media.update')"
          :label="t('common.actions.save')"
          class="ms-2"
          :loading="saving"
          :disabled="!dirty"
          @click="save"
        />
      </div>
    </template>
  </USlideover>
</template>
