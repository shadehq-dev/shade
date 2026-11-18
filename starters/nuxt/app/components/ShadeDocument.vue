<script setup lang="ts">
/**
 * The head of a page made in SHADE (`pageHead` on the server): its language, the colour mode script with dark colours,
 * the site's styles and the theme after them. Part of "Pages made in SHADE" (README).
 */
const props = defineProps<{ head: { locale: string, mode: 'light' | 'dark' | null, modeScript: string | null, styles: string, theme: string } }>()

useHead(() => ({
  htmlAttrs: { 'lang': props.head.locale, 'data-shade-mode': props.head.mode ?? undefined },
  script: props.head.modeScript ? [{ innerHTML: props.head.modeScript }] : [],
  style: [
    ...(props.head.styles ? [{ 'innerHTML': props.head.styles, 'data-shade-styles': '' }] : []),
    ...(props.head.theme ? [{ innerHTML: props.head.theme }] : [])
  ]
}))
</script>

<template>
  <slot />
</template>
