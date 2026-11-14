<script setup lang="ts">
/**
 * A page's content column (UI review 5e): one width per kind of page instead of a width per page. `narrow` for forms
 * and settings, `default` for pages of cards and short lists, `wide` for the dashboard (its grid, up to 100rem, so it fills a large screen); lists and the website editor
 * stay full width and don't use it. `intro` is the page's intro paragraph, the same everywhere.
 */
withDefaults(defineProps<{ width?: 'narrow' | 'default' | 'wide', intro?: string }>(), { width: 'default', intro: undefined })

const widths = { narrow: 'max-w-2xl', default: 'max-w-3xl', wide: 'max-w-[100rem]' } as const
</script>

<template>
  <div class="mx-auto flex w-full flex-col gap-6" :class="widths[width]">
    <p v-if="intro" class="text-sm text-muted">
      {{ intro }}
    </p>
    <slot />
  </div>
</template>
