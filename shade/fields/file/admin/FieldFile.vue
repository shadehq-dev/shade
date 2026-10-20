<script setup lang="ts">
import type { FieldOf } from '../../descriptor'
import type { ImageValue } from '../../values'
import type { Media } from '../../../features/media/shared'

/**
 * A document (PDF) from the media library: choose or upload one in the picker, see which is chosen, remove it.
 * The value is stored like an image's (`{ mediaId }`). A field whose `accept` takes only images opens the picker on
 * images, one that takes only fonts on web fonts (a plugin's theme screen, decision 0059); otherwise on documents. The
 * server checks `accept` on save.
 */
const props = defineProps<{ field: FieldOf<'file'> }>()
const model = defineModel<ImageValue | null>()
const { t } = useI18n()
const { cache, load } = useMedia()

const open = ref(false)
/** Fonts only (`accept: ['font/woff2']`): the picker shows web fonts. */
const fonts = computed(() => !!props.field.accept?.length && props.field.accept.every(entry => entry.startsWith('font/')))
/** Images only (`accept: ['image/*']`): the picker shows images; otherwise documents. */
const documents = computed(() => !fonts.value && (!props.field.accept?.length || !props.field.accept.every(entry => entry.startsWith('image/'))))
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
      @click="model = null"
    />
    <MediaPicker
      v-model:open="open"
      :documents="documents"
      :fonts="fonts"
      :selected-id="model?.mediaId ?? null"
      @select="choose"
    />
  </div>
</template>
