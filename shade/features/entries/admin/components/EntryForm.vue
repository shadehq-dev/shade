<script setup lang="ts">
import type { CollectionConfig } from '../../shared'
import type { ValidationIssue } from '../../../../kernel/common'
import type { FieldTranslating } from '../composables/useFieldIssues'

/**
 * Form for a collection entry, generated from the collection's fields (FieldForm, a FieldRenderer per field).
 * Stateless: receives data, emits new data. Server VALIDATION issues (paths `data.<field path>`)
 * appear next to their fields; a field with `showIf` shows only while its sibling has that value. `translating`: editing another language than the default (see FieldRenderer).
 * `access`: the team member's field rules (decision 0006 point 16): hidden fields are left out, read-only ones disabled.
 * `published`: the entry has a published version, so a slug with `from` keeps its value (what others know it by).
 */
defineProps<{
  collection: CollectionConfig
  modelValue: Record<string, unknown>
  disabled?: boolean
  issues?: readonly ValidationIssue[]
  translating?: FieldTranslating | null
  access?: Readonly<Record<string, 'read' | 'hidden'>>
  published?: boolean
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
    :access="access"
    :published="published"
    @update:model-value="emit('update:modelValue', $event)"
  />
</template>
