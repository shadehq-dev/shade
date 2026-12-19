<script setup lang="ts">
import type { FieldOf } from '../../descriptor'

defineProps<{ field: FieldOf<'toggle'> }>()
const model = defineModel<boolean>({ default: false })
</script>

<template>
  <USwitch v-model="model" />
</template>
