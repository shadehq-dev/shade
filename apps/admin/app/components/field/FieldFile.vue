<script setup lang="ts">
import type { FieldOf, ImageValue } from '@shadecms/shade/schema'

/**
 * Non-image file (PDF, document) from the media library.
 * TODO(09-collections): MediaPicker filtered to `field.accept`; needs the media service to accept those mime
 * types (phase 03 only allows images) — extend ALLOWED mime handling for files deliberately.
 */
defineProps<{ field: FieldOf<'file'> }>()
const model = defineModel<ImageValue | null>()
</script>

<template>
  <UButton
    color="neutral"
    variant="outline"
    icon="i-lucide-paperclip"
    :label="model ? 'Change file' : 'Choose file'"
  />
</template>
