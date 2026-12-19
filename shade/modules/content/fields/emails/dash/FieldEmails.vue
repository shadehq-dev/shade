<script setup lang="ts">
import type { FieldOf } from '../../descriptor'

/** A list of email addresses, one tag each: typed and added with Enter or a comma, removed with its cross. */
defineProps<{ field: FieldOf<'emails'>, path?: string }>()
const model = defineModel<string[] | null>()
</script>

<template>
  <UInputTags
    :model-value="model ?? []"
    :max="field.max ?? 20"
    add-on-paste
    add-on-blur
    :delimiter="/[\s,;]+/"
    class="w-full"
    @update:model-value="model = [...$event].map(address => String(address).trim()).filter(Boolean)"
  />
</template>
