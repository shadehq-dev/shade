<script setup lang="ts">
import type { FieldOf } from '../../../features/entries/shared/fields'

defineProps<{ field: FieldOf<'number'> }>()
const model = defineModel<number | null>()
</script>

<template>
  <UInputNumber
    v-model="model"
    :min="field.min"
    :max="field.max"
    :step="field.step"
    class="w-full"
  />
</template>
