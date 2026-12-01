<script setup lang="ts">
import { fieldShown, type FieldDescriptor, type ValidationIssue } from '@shadestack/core/schema'

/**
 * A form from a list of field descriptors, every field through FieldRenderer: what an entry is edited with
 * (EntryForm), and one of the admin host's components for plugins' screens (ADMIN_HOST_COMPONENTS, decision 0012), so
 * a plugin's page or settings section builds its forms from SHADE's field editors instead of copying them.
 * Stateless: receives the values, emits new ones. The server's VALIDATION issues appear next to their fields
 * (`issuePrefix` is stripped from their paths: `data` for an entry's); a field with `showIf` shows only while its
 * sibling has that value. Wrap it in a `UForm` (or a `form`) for submitting. `access`: the team member's field rules
 * (decision 0010 point 18), by top-level field: a hidden field is left out, a read-only one shown disabled.
 */
const props = withDefaults(defineProps<{
  fields: readonly FieldDescriptor[]
  modelValue: Record<string, unknown>
  disabled?: boolean
  issues?: readonly ValidationIssue[]
  issuePrefix?: string
  /** Editing another language than the default (see FieldRenderer). */
  translating?: ReturnType<typeof useFieldTranslating>['value']
  /** The team member's field rules, by top-level field name: `read` or `hidden`; a field not listed is editable. */
  access?: Readonly<Record<string, 'read' | 'hidden'>>
  /** The entry has a published version: a slug with `from` keeps the value it has (see FieldText). */
  published?: boolean
}>(), { disabled: false, issues: () => [], issuePrefix: '', translating: null, access: () => ({}), published: false })

const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>]
}>()

provideFieldContext(toRef(props, 'issues'), toRef(props, 'modelValue'), props.issuePrefix, toRef(props, 'translating'), toRef(props, 'published'))

// Fields that need the row to themselves; the others flow into columns (decision 0012 point 12).
const WIDE_KINDS: ReadonlySet<string> = new Set(['richtext', 'textarea', 'json', 'repeater', 'group'])

function update(name: string, value: unknown) {
  emit('update:modelValue', { ...props.modelValue, [name]: value })
}
</script>

<template>
  <fieldset :disabled="disabled" class="form-grid">
    <FieldRenderer
      v-for="field in fields.filter(candidate => access[candidate.name] !== 'hidden' && fieldShown(candidate, modelValue))"
      :key="field.name"
      :class="{ 'form-grid-wide': WIDE_KINDS.has(field.kind) }"
      :field="field"
      :read-only="access[field.name] === 'read'"
      :model-value="modelValue[field.name]"
      @update:model-value="update(field.name, $event)"
    />
  </fieldset>
</template>
