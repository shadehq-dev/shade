<script setup lang="ts">
import type { StatusTone } from '~/utils/patterns'

/** `StatusBadge`: one map of a screen's states to tones, each state in a dot and its word; a state the map doesn't name is neutral. */
const { t } = useI18n()
const tones: Partial<Record<string, StatusTone>> = { paid: 'success', pending: 'warning', failed: 'error', shipped: 'info' }
const states = ['paid', 'pending', 'failed', 'shipped', 'expired'] as const
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <StatusBadge
      v-for="state in states"
      :key="state"
      :status="state"
      :tones="tones"
      :label="t(`gallery.patterns.statusBadge.${state}`)"
    />
  </div>
</template>
