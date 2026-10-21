<script setup lang="ts">
import { FIELD_TYPES, holdsTranslatable } from '@shadestack/core/fields'
import type { FieldDescriptor } from '@shadestack/core/schema'

/**
 * Renders the input component for one field descriptor. Used by BlockForm, EntryForm, FieldGroup and
 * FieldRepeater (nested fields), so every form in the admin goes through here. Shows the server's validation
 * message for this field's `path` (provided by the enclosing form, see useFieldIssues).
 * In another language than the default, fields that are the same in every language are locked, and text that is
 * not translated yet says so (decision 0005).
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
const { t } = useI18n()

// The definition's texts in the admin's language (known issue 3.3); the editor component gets them too.
const labelled = useLabelledField()
const shown = computed(() => labelled(props.field))

const translating = useFieldTranslating()
const locked = computed(() => !!translating.value && !holdsTranslatable(props.field))
const untranslated = computed(() => !!translating.value?.missing.has(fieldPath.value))
const help = computed(() => locked.value
  ? t('app.fields.sameInEveryLanguage', { language: translating.value!.defaultLanguage })
  : shown.value.help)
</script>

<template>
  <UFormField
    :name="fieldPath"
    :label="shown.label"
    :help="help"
    :required="field.required"
    :error="issue"
  >
    <template v-if="untranslated" #hint>
      <span class="inline-flex items-center gap-1 text-warning">
        <UIcon name="i-lucide-languages" class="size-3.5" />
        {{ t('app.fields.notTranslated', { language: translating!.defaultLanguage }) }}
      </span>
    </template>
    <fieldset :disabled="locked" class="contents">
      <component
        :is="component"
        :field="shown"
        :path="fieldPath"
        :model-value="modelValue"
        @update:model-value="emit('update:modelValue', $event)"
      />
    </fieldset>
  </UFormField>
</template>
