<script setup lang="ts">
import type { CollectionConfig } from '../../shared'
import type { ValidationIssue } from '../../../../platform/common'
import type { FieldTranslating } from '../composables/useFieldIssues'

/**
 * Form for a collection entry, generated from the collection's fields (FieldForm, a FieldRenderer per field).
 * Stateless like BlockForm: receives data, emits new data. Server VALIDATION issues (paths `data.<field path>`)
 * appear next to their fields; a field with `showIf` shows only while its sibling has that value. `translating`: editing another language than the default (see FieldRenderer).
 */
defineProps<{
  collection: CollectionConfig
  modelValue: Record<string, unknown>
  disabled?: boolean
  issues?: readonly ValidationIssue[]
  translating?: FieldTranslating | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>]
}>()
</script>

<template>
  <FieldForm
    :fields="collection.fields"
    :model-value="modelValue"
    :disabled="disabled"
    :issues="issues"
    issue-prefix="data"
    :translating="translating"
    @update:model-value="emit('update:modelValue', $event)"
  />
</template>
