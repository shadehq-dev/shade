<script setup lang="ts">
import { FIELD_TYPES } from '@shadecms/shade/fields'
import type { FieldDescriptor } from '@shadecms/shade/schema'

/**
 * Renders the input component for one field descriptor. Used by BlockForm, EntryForm, FieldGroup and
 * FieldRepeater (nested fields), so every form in the admin goes through here. Shows the server's validation
 * message for this field's `path` (provided by the enclosing form, see useFieldIssues).
 */
const props = defineProps<{
  field: FieldDescriptor
  modelValue: unknown
  /** Dotted path from the form's root, e.g. `seo.title` or `items.2.label`. Defaults to the field name. */
  path?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: unknown]
}>()

// Each field type names its editor component (shade/fields/<kind>/admin).
const component = computed(() => resolveComponent(FIELD_TYPES[props.field.kind].component))
const fieldPath = computed(() => props.path ?? props.field.name)
const issue = useFieldIssue(fieldPath)
</script>

<template>
  <UFormField
    :name="fieldPath"
    :label="field.label"
    :help="field.help"
    :required="field.required"
    :error="issue"
  >
    <component
      :is="component"
      :field="field"
      :path="fieldPath"
      :model-value="modelValue"
      @update:model-value="emit('update:modelValue', $event)"
    />
  </UFormField>
</template>
