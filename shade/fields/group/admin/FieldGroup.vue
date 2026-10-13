<script setup lang="ts">
import { fieldShown, type FieldOf } from '../../../features/entries/shared/fields'

/** A set of related fields stored together (e.g. SEO, address). Emits a new object on every change. */
const props = defineProps<{ field: FieldOf<'group'>, path?: string }>()
const model = defineModel<Record<string, unknown> | null>()

function update(name: string, value: unknown) {
  model.value = { ...(model.value ?? {}), [name]: value }
}

const childPath = (name: string) => `${props.path ?? props.field.name}.${name}`
</script>

<template>
  <UCard :ui="{ body: 'flex flex-col gap-4' }">
    <FieldRenderer
      v-for="child in field.fields.filter(candidate => fieldShown(candidate, model))"
      :key="child.name"
      :field="child"
      :path="childPath(child.name)"
      :model-value="model?.[child.name]"
      @update:model-value="update(child.name, $event)"
    />
  </UCard>
</template>
