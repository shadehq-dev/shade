<script setup lang="ts">
import type { FieldOf } from '../../../features/entries/shared/fields'
import type { ImageValue } from '../../../features/entries/shared/values'

/**
 * Non-image file (PDF, document) from the media library.
 * TODO(09-collections): MediaPicker filtered to `field.accept`; needs the media service to accept those mime
 * types (phase 03 only allows images) — extend ALLOWED mime handling for files deliberately.
 */
defineProps<{ field: FieldOf<'file'> }>()
const model = defineModel<ImageValue | null>()
const { t } = useI18n()
</script>

<template>
  <UButton
    color="neutral"
    variant="outline"
    icon="i-lucide-paperclip"
    :label="model ? t('app.fields.file.change') : t('app.fields.file.choose')"
  />
</template>
