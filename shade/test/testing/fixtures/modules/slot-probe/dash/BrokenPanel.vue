<script setup lang="ts">
/** Always fails while it renders: the post's editor around it must keep working, and the error must reach the log. */
function explode(): string {
  throw new Error('The slot probe panel is broken on purpose')
}
</script>

<template>
  <p>{{ explode() }}</p>
</template>
