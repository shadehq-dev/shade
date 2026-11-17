<script setup lang="ts">
/**
 * One setting that is on or off (an admin pattern, decision 0009 point 16): its `label` and one line of what it does
 * (`description`) on the left, the switch on the right. The label names the switch and the description describes it,
 * for assistive technology. `error` is the server's message for it; the `hint` slot sits beside the label (a lock for a
 * setting the team member may only read). Every toggle field of a form is drawn as one (`FieldRenderer`).
 */
withDefaults(defineProps<{ label: string, description?: string, error?: string, disabled?: boolean }>(), {
  description: undefined,
  error: undefined,
  disabled: false
})
const model = defineModel<boolean>({ default: false })
const id = useId()
</script>

<template>
  <div class="flex items-start justify-between gap-4">
    <div class="flex min-w-0 flex-col gap-0.5">
      <div class="flex flex-wrap items-center gap-x-2">
        <label :for="id" class="text-sm font-medium text-highlighted">{{ label }}</label>
        <span v-if="$slots.hint" class="text-xs text-muted">
          <slot name="hint" />
        </span>
      </div>
      <p v-if="description" :id="`${id}-description`" class="text-sm text-muted">
        {{ description }}
      </p>
      <p v-if="error" :id="`${id}-error`" class="text-sm text-error">
        {{ error }}
      </p>
    </div>
    <USwitch
      :id="id"
      v-model="model"
      class="shrink-0 pt-0.5"
      :disabled="disabled"
      :aria-describedby="[description ? `${id}-description` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined"
      :aria-invalid="error ? true : undefined"
    />
  </div>
</template>
