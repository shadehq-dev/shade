<script setup lang="ts">
import type { FieldOf } from '../../../features/entries/shared/fields'

defineProps<{ field: FieldOf<'textarea'> }>()
const model = defineModel<string>()
</script>

<template>
  <UTextarea
    v-model="model"
    :placeholder="field.placeholder"
    :maxlength="field.maxLength"
    :rows="field.rows ?? 3"
    autoresize
    class="w-full"
  />
</template>
