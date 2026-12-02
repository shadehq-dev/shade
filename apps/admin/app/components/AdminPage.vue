<script setup lang="ts">
/**
 * A page's content: the sheet's full width with the shell's padding, whatever the page holds (decision 0012 point 12).
 * Forms and settings put their fields in an `AdminFormGrid`; `intro` is the page's intro paragraph, the same
 * everywhere, narrow for reading while the page is not.
 */
defineProps<{ intro?: string }>()
</script>

<template>
  <div class="flex w-full flex-col gap-(--shade-gap)">
    <p v-if="intro" class="reading-measure text-sm text-muted">
      {{ intro }}
    </p>
    <slot />
  </div>
</template>
