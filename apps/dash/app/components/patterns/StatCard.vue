<script setup lang="ts">
/**
 * One figure (an admin pattern, decision 0012 point 16): its `label`, the `value` in mono with tabular figures (a
 * number is written in the admin's language), an optional `help` line and, with `previous`, the change on the period
 * before in words ("20% more"), with `compared` naming that period ("20% more than the 30 days before"). Several
 * go in a `StatRow`.
 */
const props = withDefaults(defineProps<{ label: string, value: number | string, previous?: number | null, compared?: string, help?: string }>(), {
  previous: null,
  compared: undefined,
  help: undefined
})
const { t, locale } = useI18n()

const shown = computed(() => typeof props.value === 'number' ? new Intl.NumberFormat(locale.value).format(props.value) : props.value)
const change = computed(() => typeof props.value === 'number' ? statChange(props.value, props.previous) : null)
const icons = { up: 'i-lucide-arrow-up-right', down: 'i-lucide-arrow-down-right', same: 'i-lucide-arrow-right', new: 'i-lucide-sparkle' } as const
const changeText = computed(() => {
  if (!change.value) return ''
  const key = `common.patterns.stat.${change.value.direction}${props.compared ? 'Than' : ''}`
  return t(key, { percent: 'percent' in change.value ? change.value.percent : 0, compared: props.compared ?? '' })
})
</script>

<template>
  <UCard :ui="{ body: 'flex flex-col gap-1 p-4 sm:p-4' }">
    <p class="text-sm text-muted">
      {{ label }}
    </p>
    <p class="font-mono text-3xl font-semibold tabular-nums text-highlighted" data-slot="value">
      {{ shown }}
    </p>
    <p v-if="change" class="flex items-center gap-1 text-xs text-muted" data-slot="change">
      <UIcon :name="icons[change.direction]" class="size-3.5 shrink-0" aria-hidden="true" />
      <span>{{ changeText }}</span>
    </p>
    <p v-if="help" class="text-xs text-muted">
      {{ help }}
    </p>
  </UCard>
</template>
