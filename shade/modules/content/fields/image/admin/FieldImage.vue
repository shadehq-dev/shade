<script setup lang="ts">
import type { FieldOf } from '../../descriptor'
import type { ImageValue } from '../../values'
import type { Media } from '../../../../../modules/media/media/shared'

/**
 * Image field: thumbnail of the chosen media item, "Choose" opens MediaPicker, clear sets null.
 * The item is resolved through the shared media cache, so a form full of images loads each one once.
 */
const props = defineProps<{ field: FieldOf<'image'>, path?: string }>()
const model = defineModel<ImageValue | null>()
const { t } = useI18n()
const undoToast = useUndoToast()
/** Takes the image off the field; Undo puts it back (the media item itself stays in the library). */
function clear() {
  const before = model.value
  model.value = null
  undoToast(t('app.fields.image.removed'), () => {
    model.value = before
  })
}

const { cache, load } = useMedia()
const pickerOpen = ref(false)
const missing = ref(false)

const preview = computed<Media | null>(() => (model.value ? cache.value[model.value.mediaId] ?? null : null))

watch(() => model.value?.mediaId, async (id) => {
  missing.value = false
  if (id) missing.value = !(await load(id))
}, { immediate: true })

function onSelect(media: Media) {
  model.value = { mediaId: media.id }
}

const frameStyle = computed(() => (props.field.aspectRatio ? { aspectRatio: props.field.aspectRatio } : { aspectRatio: '1' }))
</script>

<template>
  <div class="flex items-center gap-3">
    <button
      v-if="model"
      type="button"
      class="h-16 shrink-0 overflow-hidden rounded-lg bg-elevated ring ring-default hover:ring-primary"
      :style="frameStyle"
      :aria-label="preview ? t('app.fields.image.changeNamed', { filename: preview.filename }) : t('app.fields.image.change')"
      @click="pickerOpen = true"
    >
      <img
        v-if="preview"
        :src="thumbnailUrl(preview)"
        :alt="preview.alt"
        class="size-full object-cover"
        :style="preview.focal ? { objectPosition: `${preview.focal.x * 100}% ${preview.focal.y * 100}%` } : undefined"
      >
      <UIcon v-else-if="missing" name="i-lucide-image-off" class="size-5 text-muted" />
    </button>
    <div class="flex min-w-0 flex-col gap-1">
      <div class="flex items-center gap-1">
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-image"
          :label="model ? t('app.fields.image.changeShort') : t('app.fields.image.choose')"
          @click="pickerOpen = true"
        />
        <UButton
          v-if="model"
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          :aria-label="t('app.fields.image.remove')"
          :title="t('app.fields.image.remove')"
          @click="clear"
        />
      </div>
      <p v-if="preview" class="truncate text-xs text-muted">
        {{ preview.filename }}
      </p>
      <UBadge
        v-if="preview && !preview.alt"
        color="warning"
        variant="subtle"
        :label="t('app.fields.image.noAlt')"
        class="w-fit"
      />
      <UBadge
        v-else-if="missing"
        color="error"
        variant="subtle"
        :label="t('app.fields.image.missing')"
        class="w-fit"
      />
    </div>
    <MediaPicker v-model:open="pickerOpen" :selected-id="model?.mediaId" @select="onSelect" />
  </div>
</template>
