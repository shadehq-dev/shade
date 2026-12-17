<script setup lang="ts">
import type { FieldOf } from '../../descriptor'
import type { ImageValue } from '../../values'
import type { Media } from '../../../../../modules/media/media/shared'

/**
 * A file from the media library, a document (PDF) unless `accept` says otherwise: choose or upload one in the picker,
 * see which is chosen, remove it. The value is stored like an image's (`{ mediaId }`). The picker shows the one type
 * or family `accept` names (`font/woff2` for a module's theme screen, decision 0012; `video/*`, `audio/*` or `text/vtt`
 * for the website's media), images when it takes only images, fonts when only fonts; otherwise documents. The server
 * checks `accept` on save.
 */
const props = defineProps<{ field: FieldOf<'file'> }>()
const model = defineModel<ImageValue | null>()
const { t } = useI18n()
const { cache, load } = useMedia()

const open = ref(false)
const mime = computed(() => {
  const accept = props.field.accept ?? []
  if (accept.length === 1) return accept[0]!
  if (accept.length && accept.every(entry => entry.startsWith('image/'))) return 'image/*'
  if (accept.length && accept.every(entry => entry.startsWith('font/'))) return 'font/woff2'
  return 'application/pdf'
})
const chosen = computed<Media | null>(() => (model.value ? cache.value[model.value.mediaId] ?? null : null))
watch(() => model.value?.mediaId, (id) => {
  if (id) void load(id).catch(() => null)
}, { immediate: true })

const choose = (media: Media) => {
  model.value = { mediaId: media.id }
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <span v-if="model" class="flex min-w-0 items-center gap-2 text-sm" data-testid="file-chosen">
      <UIcon name="i-lucide-file-text" class="size-5 shrink-0 text-muted" />
      <a
        v-if="chosen"
        :href="chosen.url"
        target="_blank"
        rel="noopener"
        class="truncate text-primary"
      >{{ chosen.filename }}</a>
      <span v-else class="text-muted">{{ t('app.fields.file.attached') }}</span>
    </span>
    <UButton
      color="neutral"
      variant="outline"
      icon="i-lucide-paperclip"
      :label="model ? t('app.fields.file.change') : t('app.fields.file.choose')"
      :aria-label="`${model ? t('app.fields.file.change') : t('app.fields.file.choose')}: ${props.field.label}`"
      @click="open = true"
    />
    <UButton
      v-if="model && !props.field.required"
      color="neutral"
      variant="ghost"
      icon="i-lucide-x"
      :aria-label="t('app.fields.file.remove')"
      :title="t('app.fields.file.remove')"
      @click="model = null"
    />
    <MediaPicker
      v-model:open="open"
      :mime="mime"
      :selected-id="model?.mediaId ?? null"
      @select="choose"
    />
  </div>
</template>
