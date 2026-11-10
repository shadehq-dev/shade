<script setup lang="ts">
import type { FieldOf } from '../../descriptor'

/** A choice from `field.options`; a field that is not required can be cleared back to empty. */
const props = defineProps<{ field: FieldOf<'select'> }>()
const model = defineModel<string | null>()
const { t } = useI18n()
</script>

<template>
  <div class="flex items-center gap-1">
    <USelect
      :model-value="model ?? undefined"
      :items="[...props.field.options]"
      value-key="value"
      label-key="label"
      class="w-full"
      @update:model-value="model = $event"
    />
    <UButton
      v-if="model && !props.field.required"
      icon="i-lucide-x"
      color="neutral"
      variant="ghost"
      size="sm"
      :aria-label="t('app.fields.select.clear')"
      :title="t('app.fields.select.clear')"
      @click="model = null"
    />
  </div>
</template>
