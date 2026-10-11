<script setup lang="ts">
import type { FieldOf } from '../../../features/entries/shared/fields'

defineProps<{ field: FieldOf<'select'> }>()
const model = defineModel<string>()
</script>

<template>
  <USelect
    v-model="model"
    :items="[...field.options]"
    value-key="value"
    label-key="label"
    class="w-full"
  />
</template>
