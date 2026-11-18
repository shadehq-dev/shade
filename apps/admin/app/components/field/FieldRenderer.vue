<script setup lang="ts">
import { FIELD_TYPES, holdsTranslatable } from '@shadestack/core/fields'
import type { FieldDescriptor } from '@shadestack/core/schema'

/**
 * Renders the input component for one field descriptor. Used by EntryForm, FieldGroup and
 * FieldRepeater (nested fields), so every form in the admin goes through here. Shows the server's validation
 * message for this field's `path` (provided by the enclosing form, see useFieldIssues).
 * In another language than the default, fields that are the same in every language are locked, and text that is
 * not translated yet says so (decision 0005); translated text that is out of date says so, with the default language's
 * new text and Mark as done (decision 0005 point 7.1). `readOnly`: the team member's role may read the field, not change it
 * (decision 0006 point 16): it is shown disabled, with a note screen readers read with the field.
 * A toggle is drawn as a `SettingRow` (an admin pattern, decision 0009 point 16): its label and one line of help beside
 * the switch, so every form's on/off settings look the same, a plugin's settings among them.
 */
const props = defineProps<{
  field: FieldDescriptor
  modelValue: unknown
  /** Dotted path from the form's root, e.g. `seo.title` or `items.2.label`. Defaults to the field name. */
  path?: string
  /** The team member's role may read this field, not change it (decision 0006 point 16). */
  readOnly?: boolean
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
const outdated = computed(() => !!translating.value?.outdated?.has(fieldPath.value))
const marking = ref(false)
async function markDone() {
  if (!translating.value?.markDone || marking.value) return
  marking.value = true
  try {
    await translating.value.markDone(fieldPath.value)
  } finally {
    marking.value = false
  }
}
const help = computed(() => locked.value
  ? t('app.fields.sameInEveryLanguage', { language: translating.value!.defaultLanguage })
  : shown.value.help)
</script>

<template>
  <fieldset v-if="field.kind === 'toggle'" :disabled="locked || readOnly" class="contents">
    <SettingRow
      :name="fieldPath"
      :label="shown.label"
      :description="help"
      :error="issue"
      :model-value="modelValue === true"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <template v-if="readOnly" #hint>
        <span class="inline-flex items-center gap-1" data-testid="field-read-only">
          <UIcon name="i-lucide-lock" class="size-3.5" />
          {{ t('app.fields.readOnly') }}
        </span>
      </template>
    </SettingRow>
  </fieldset>
  <UFormField
    v-else
    :name="fieldPath"
    :label="shown.label"
    :help="help"
    :required="field.required"
    :error="issue"
    :hint="readOnly ? t('app.fields.readOnly') : undefined"
  >
    <template v-if="untranslated || outdated || readOnly" #hint>
      <span v-if="readOnly" class="inline-flex items-center gap-1" data-testid="field-read-only">
        <UIcon name="i-lucide-lock" class="size-3.5" />
        {{ t('app.fields.readOnly') }}
      </span>
      <span v-if="untranslated" class="inline-flex items-center gap-1 text-warning">
        <UIcon name="i-lucide-languages" class="size-3.5" />
        {{ t('app.fields.notTranslated', { language: translating!.defaultLanguage }) }}
      </span>
      <span v-if="outdated" class="inline-flex items-center gap-1 text-warning" data-testid="field-outdated-hint">
        <UIcon name="i-lucide-clock-alert" class="size-3.5" />
        {{ t('app.fields.outdated') }}
      </span>
    </template>
    <fieldset :disabled="locked || readOnly" class="contents">
      <component
        :is="component"
        :field="shown"
        :path="fieldPath"
        :model-value="modelValue"
        @update:model-value="emit('update:modelValue', $event)"
      />
    </fieldset>
    <div
      v-if="outdated"
      class="mt-2 flex flex-col items-start gap-2 rounded-xl border border-warning/40 bg-warning/5 p-2 text-sm"
      data-testid="field-outdated"
    >
      <p class="min-w-0 break-words">
        <span class="text-muted">{{ t('app.fields.newSourceText', { language: translating!.defaultLanguage }) }}</span>
        {{ ' ' }}<span class="whitespace-pre-line">{{ translating!.sourceTextAt?.(fieldPath) }}</span>
      </p>
      <UButton
        v-if="translating!.markDone && !readOnly"
        size="xs"
        color="warning"
        variant="soft"
        icon="i-lucide-check"
        :label="t('app.fields.markDone')"
        :loading="marking"
        @click="markDone"
      />
    </div>
  </UFormField>
</template>
