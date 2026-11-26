<script setup lang="ts">
import type { StatusTone } from '~/utils/patterns'

/**
 * A state in a dot and a word (an admin pattern, decision 0012 point 16): an order's `paid`, a build's `failed`. The
 * screen keeps one map of its states to tones (`tones`: `success`, `warning`, `error`, `info`, else `neutral`) and
 * passes the state (`status`) and its word (`label`); the colour only repeats the word, so the word is always shown.
 * `tone` sets the tone directly, without a map.
 */
const props = withDefaults(defineProps<{
  label: string
  status?: string
  tones?: Partial<Record<string, StatusTone>>
  tone?: StatusTone
}>(), { status: undefined, tones: () => ({}), tone: undefined })

const shown = computed<StatusTone>(() => props.tone ?? (props.status === undefined ? 'neutral' : toneOf(props.status, props.tones)))
</script>

<template>
  <UBadge
    variant="subtle"
    :color="shown"
    :data-tone="shown"
    :data-status="status"
    class="gap-1.5"
  >
    <template #leading>
      <span class="size-2 shrink-0 rounded-full border" :class="TONE_DOT[shown]" aria-hidden="true" />
    </template>
    {{ label }}
  </UBadge>
</template>
