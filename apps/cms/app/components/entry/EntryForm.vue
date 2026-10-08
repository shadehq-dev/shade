<script setup lang="ts">
import type { CollectionConfig } from '@shadecms/shade/collections'
import type { ValidationIssue } from '@shadecms/shade/schema'

/**
 * Form for a collection entry, generated from the collection's fields (FieldRenderer per field).
 * Stateless like BlockForm: receives data, emits new data. Server VALIDATION issues (paths `data.<field path>`)
 * appear next to their fields.
 */
const props = defineProps<{
  collection: CollectionConfig
  modelValue: Record<string, unknown>
  disabled?: boolean
  issues?: readonly ValidationIssue[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>]
}>()

provideFieldContext(toRef(props, 'issues'), toRef(props, 'modelValue'), 'data')

function update(name: string, value: unknown) {
  emit('update:modelValue', { ...props.modelValue, [name]: value })
}
</script>

<template>
  <fieldset :disabled="disabled" class="flex flex-col gap-4">
    <FieldRenderer
      v-for="field in collection.fields"
      :key="field.name"
      :field="field"
      :model-value="modelValue[field.name]"
      @update:model-value="update(field.name, $event)"
    />
  </fieldset>
</template>
