<script setup lang="ts">
import { slugify } from '../../../kernel/common'
import type { FieldOf } from '../../descriptor'

/**
 * Single-line input for text, email, url and slug fields. A slug field with `from` follows that field
 * (slugified) as long as the slug is empty or still equals the derived value, i.e. until it is edited by hand.
 */
const props = defineProps<{ field: FieldOf<'text' | 'email' | 'url' | 'slug'>, path?: string }>()
const model = defineModel<string | null>()

const type = computed(() => props.field.kind === 'email' ? 'email' : props.field.kind === 'url' ? 'url' : 'text')
const placeholder = computed(() => props.field.kind === 'text' ? props.field.placeholder : undefined)
const maxlength = computed(() => props.field.kind === 'text' ? props.field.maxLength : undefined)

const values = useFormValues()
const source = computed(() => (props.field.kind === 'slug' && props.field.from ? values.value[props.field.from] : undefined))
watch(source, (next, previous) => {
  if (typeof next !== 'string') return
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
