<script setup lang="ts">
/**
 * How long ago a moment was ("3 hours ago"), for lists; the exact moment shows on hover, in the site's time zone, and
 * the `<time>` element carries it for assistive technology and copying. Details show `formatDate` instead.
 */
defineProps<{ value: string }>()
</script>

<template>
  <time :datetime="value" :title="formatDate(value)">{{ timeAgo(value) }}</time>
</template>
