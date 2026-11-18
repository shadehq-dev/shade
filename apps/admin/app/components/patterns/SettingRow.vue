<script setup lang="ts">
/**
 * One setting that is on or off (an admin pattern, decision 0009 point 16): its `label` and one line of what it does
 * (`description`) on the left, the switch on the right. It is Nuxt UI's form field laid out across, so the label names
 * the switch, the description and `error` (the server's message) describe it, and a form's validation finds it by
 * `name`. The `hint` slot sits beside the label (a lock for a setting the team member may only read). Every toggle
 * field of a form is drawn as one (`FieldRenderer`).
 */
withDefaults(defineProps<{ label: string, description?: string, error?: string, name?: string, disabled?: boolean }>(), {
  description: undefined,
  error: undefined,
  name: undefined,
  disabled: false
})
const model = defineModel<boolean>({ default: false })
</script>

<template>
  <UFormField
    :label="label"
    :description="description"
    :error="error"
    :name="name"
    orientation="horizontal"
    :ui="{ root: 'justify-between gap-4', wrapper: 'min-w-0 flex-1', labelWrapper: 'justify-start gap-2', container: 'flex shrink-0 flex-col items-end' }"
  >
    <template v-if="$slots.hint" #hint>
      <slot name="hint" />
    </template>
    <USwitch v-model="model" :disabled="disabled" />
  </UFormField>
</template>
