<script setup lang="ts">
/**
 * A row of `StatCard`s (an admin pattern, decision 0012 point 16): one column on a phone, two from a small screen,
 * `columns` (2 to 4, default 4) on a large one.
 */
withDefaults(defineProps<{ columns?: 2 | 3 | 4 }>(), { columns: 4 })
const large = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4' } as const
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-2" :class="large[columns]">
    <slot />
  </div>
</template>
