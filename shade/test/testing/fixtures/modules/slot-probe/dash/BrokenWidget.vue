<script setup lang="ts">
/** Always fails while it sets up: the dashboard around it must keep working, and the error must reach the log. */
throw new Error('The slot probe widget is broken on purpose')
</script>

<template>
  <p>Never shown.</p>
</template>
