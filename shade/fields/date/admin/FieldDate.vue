<script setup lang="ts">
import type { FieldOf } from '../../../features/entries/shared/fields'

/**
 * Date (`YYYY-MM-DD`) or date-time input. Date-times are edited in the browser's local time and stored as an
 * ISO timestamp (UTC), which the API keeps as timestamptz.
 */
const props = defineProps<{ field: FieldOf<'date'>, path?: string }>()
const model = defineModel<string | null>()

const pad = (value: number) => String(value).padStart(2, '0')

/** ISO timestamp → `YYYY-MM-DDTHH:mm` in local time for `datetime-local`. */
function toLocalInput(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const inputValue = computed(() => {
  if (!model.value) return ''
  return props.field.time ? toLocalInput(model.value) : model.value
})

function onInput(value: string | number) {
  const text = String(value)
  if (!text) {
    model.value = null
    return
  }
  model.value = props.field.time ? new Date(text).toISOString() : text
}
</script>

<template>
  <UInput
    :model-value="inputValue"
    :type="field.time ? 'datetime-local' : 'date'"
    class="w-full"
    @update:model-value="onInput"
  />
</template>
