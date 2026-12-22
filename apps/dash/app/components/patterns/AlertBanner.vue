<script setup lang="ts">
/**
 * A message that is not a list's load error (an admin pattern, decision 0012 point 16): a saved change, a warning about
 * what a setting does, a note on what a screen shows, an error from the data itself. `tone` sets the colour and the
 * icon (info, success, warning, error); `title` is the lead and `description` the detail, either optional. The default
 * slot adds what the screen needs (a link, a button); `dismissible` adds a close button that emits `close`.
 *
 * A list that failed to load is a `ListError`, not this: that one has the retry the screen asks for.
 */
const props = withDefaults(defineProps<{
  tone?: 'info' | 'success' | 'warning' | 'error'
  title?: string
  description?: string
  dismissible?: boolean
}>(), { tone: 'info', title: undefined, description: undefined, dismissible: false })
const emit = defineEmits<{ close: [] }>()

const icons = { info: 'i-lucide-info', success: 'i-lucide-circle-check', warning: 'i-lucide-triangle-alert', error: 'i-lucide-circle-alert' } as const
const colors = { info: 'info', success: 'success', warning: 'warning', error: 'error' } as const
const icon = computed(() => icons[props.tone])
const color = computed(() => colors[props.tone])
</script>

<template>
  <UAlert
    role="status"
    :color="color"
    variant="subtle"
    :icon="icon"
    :title="title"
    :description="description"
    :close="dismissible"
    @update:open="(open: boolean) => !open && emit('close')"
  >
    <template v-if="$slots.default" #description>
      <slot />
    </template>
  </UAlert>
</template>
