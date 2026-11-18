<script setup lang="ts">
/**
 * The mono, uppercase label above a group (an admin pattern, decision 0009 point 16): a card's eyebrow, a group of
 * navigation or settings. `as` is its element (`p` by default; `h2`/`h3` where it heads a section).
 */
withDefaults(defineProps<{ as?: string }>(), { as: 'p' })
</script>

<template>
  <component :is="as" class="font-mono text-xs font-medium uppercase tracking-[0.06em] text-muted">
    <slot />
  </component>
</template>
