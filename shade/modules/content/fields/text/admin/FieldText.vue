<script setup lang="ts">
import { slugify } from '../../../../../kernel/common'
import type { FieldOf } from '../../descriptor'

/**
 * Single-line input for text, email, url and slug fields. A slug field with `from` follows that field, its sibling in
 * the same group or list item (slugified), as long as the slug is empty or still equals the derived value, i.e. until
 * it is edited by hand. Once its entry is published, a slug that has a value keeps it: it is what others know the
 * entry or item by (a form's field keys, the forms module's contract), so renaming its source no longer changes it.
 * One that is still empty, such as a field added since, follows its source as before.
 */
const props = defineProps<{ field: FieldOf<'text' | 'email' | 'url' | 'slug'>, path?: string }>()
const model = defineModel<string | null>()

const type = computed(() => props.field.kind === 'email' ? 'email' : props.field.kind === 'url' ? 'url' : 'text')
const placeholder = computed(() => props.field.kind === 'text' ? props.field.placeholder : undefined)
const maxlength = computed(() => props.field.kind === 'text' ? props.field.maxLength : undefined)

const values = useFormValues()
/** The `from` field's path: beside this one (`fields.2.label` for `fields.2.key`). */
const sourcePath = computed(() => {
  if (props.field.kind !== 'slug' || !props.field.from) return null
  const at = (props.path ?? props.field.name).split('.').slice(0, -1)
  return [...at, props.field.from].join('.')
})
const source = computed(() => (sourcePath.value ? valueAt(values.value, sourcePath.value) : undefined))
// Read once: a slug the published entry already had stays; one filled in now follows until it is saved and published.
const kept = useFieldPublished().value && !!model.value
watch(source, (next, previous) => {
  if (typeof next !== 'string' || kept) return
  const derivedBefore = typeof previous === 'string' ? slugify(previous) : ''
  if (!model.value || model.value === derivedBefore) model.value = slugify(next)
})
</script>

<template>
  <UInput
    :model-value="model ?? ''"
    :type="type"
    :placeholder="placeholder"
    :maxlength="maxlength"
    class="w-full"
    @update:model-value="model = $event === '' && field.kind !== 'text' && field.kind !== 'slug' ? null : String($event)"
  >
    <template v-if="field.kind === 'slug'" #leading>
      <span class="text-muted">/</span>
    </template>
  </UInput>
</template>
