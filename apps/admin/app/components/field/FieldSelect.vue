<script setup lang="ts">
import type { FieldOf } from '@shadecms/shade/schema'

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
