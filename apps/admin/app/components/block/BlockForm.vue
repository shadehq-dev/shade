<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { SerializedBlockDefinition } from '@shadestack/core/blocks'
import { bindingFits, fieldShown, isBinding, type FieldDescriptor, type ValidationIssue } from '@shadestack/core/schema'

/**
 * Generates the props form for one block from its definition's `fields`.
 * Stateless: receives props, emits a new props object. Reused by the page editor (phase 02)
 * and the visual editor's side panel (phase 05).
 *
 * Inside a data block (`bindable` set, decision 0005) each field can show an item field instead of fixed
 * content: the prop becomes `{ bind: '<field>' }` and the form shows which field it shows.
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
  /** Fields of the surrounding list's items, when this block is in a list's item template. */
  bindable?: readonly { name: string, label: string, kind?: string }[]
  /** Editing another language: fields that are the same in every language are locked (see FieldRenderer). */
  translating?: { language: string, defaultLanguage: string, missing: ReadonlySet<string> } | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>]
}>()

const { t } = useI18n()

const isVisible = (field: FieldDescriptor) => fieldShown(field, props.modelValue, props.variant ?? '')

function update(name: string, value: unknown) {
  emit('update:modelValue', { ...props.modelValue, [name]: value })
}

/** The item field a prop shows, or undefined for fixed content. */
const boundTo = (name: string) => {
  const value = props.modelValue[name]
  return isBinding(value) ? value.bind : undefined
}
const fieldLabel = (name: string) => props.bindable?.find(field => field.name === name)?.label ?? name

function bindMenu(field: FieldDescriptor): DropdownMenuItem[] {
  // Only item fields that fit this field (decision 0005): an image field offers images, a text field what reads as text.
  return (props.bindable ?? []).filter(item => !item.kind || bindingFits(field.kind, item.kind)).map(item => ({ label: item.label, onSelect: () => update(field.name, { bind: item.name }) }))
}

/** Back to fixed content: the block's default for that prop. */
function unbind(name: string) {
  update(name, props.definition.defaultProps[name] ?? null)
}

// Show the server's issues for this block on the matching fields.
provideFieldContext(toRef(props, 'issues'), toRef(props, 'modelValue'), props.issuePrefix ?? '', toRef(props, 'translating'))
</script>

<template>
  <div class="flex flex-col gap-4">
    <template v-for="field in definition.fields" :key="field.name">
      <div v-if="isVisible(field)" class="relative">
        <UFormField v-if="boundTo(field.name)" :label="field.label">
          <div class="flex items-center gap-2" data-testid="bound-field">
            <UBadge
              color="primary"
              variant="subtle"
              icon="i-lucide-link"
              :label="t('data.bind.shows', { field: fieldLabel(boundTo(field.name)!) })"
            />
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              :label="t('data.bind.unbind')"
              @click="unbind(field.name)"
            />
          </div>
        </UFormField>
        <FieldRenderer
          v-else
          :field="field"
          :model-value="modelValue[field.name]"
          @update:model-value="update(field.name, $event)"
        />
        <UDropdownMenu v-if="bindMenu(field).length && !boundTo(field.name) && !translating" :items="bindMenu(field)" :content="{ align: 'end' }">
          <UButton
            icon="i-lucide-link"
            size="xs"
            color="neutral"
            variant="ghost"
            class="absolute end-0 top-0"
            :aria-label="`${t('data.bind.label')}: ${field.label}`"
          />
        </UDropdownMenu>
      </div>
    </template>
  </div>
</template>
