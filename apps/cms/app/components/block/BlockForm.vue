<script setup lang="ts">
import type { SerializedBlockDefinition } from '@shadecms/shade/blocks'
import type { FieldDescriptor, ValidationIssue } from '@shadecms/shade/schema'

/**
 * Generates the props form for one block from its definition's `fields`.
 * Stateless: receives props, emits a new props object. Reused by the page editor (phase 02)
 * and the visual editor's side panel (phase 05).
 */
const props = defineProps<{
  definition: SerializedBlockDefinition
  modelValue: Record<string, unknown>
  /** Current variant, used by `showIf: { field: 'variant' }`. */
  variant?: string
  /** Server VALIDATION issues of the whole tree (paths like `3.props.headline`). */
  issues?: readonly ValidationIssue[]
  /** Path of this block's props within those issues, e.g. `3.props` or `0.children.1.props`. */
  issuePrefix?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>]
}>()

function isVisible(field: FieldDescriptor): boolean {
  if (!field.showIf) return true
  const current = field.showIf.field === 'variant' ? props.variant : props.modelValue[field.showIf.field]
  return current === field.showIf.equals
}

function update(name: string, value: unknown) {
  emit('update:modelValue', { ...props.modelValue, [name]: value })
}

// Show the server's issues for this block on the matching fields.
provideFieldContext(toRef(props, 'issues'), toRef(props, 'modelValue'), props.issuePrefix ?? '')
</script>

<template>
  <div class="flex flex-col gap-4">
    <template v-for="field in definition.fields" :key="field.name">
      <FieldRenderer
        v-if="isVisible(field)"
        :field="field"
        :model-value="modelValue[field.name]"
        @update:model-value="update(field.name, $event)"
      />
    </template>
  </div>
</template>
