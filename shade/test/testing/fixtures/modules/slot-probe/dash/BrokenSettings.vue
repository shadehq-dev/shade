<script setup lang="ts">
/** Always fails once it is mounted: the Settings screen around it must keep working, and the error must reach the log. */
onMounted(() => {
  throw new Error('The slot probe settings section is broken on purpose')
})
</script>

<template>
  <p>Shown for a moment only.</p>
</template>
