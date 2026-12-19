<script setup lang="ts">
/**
 * The fields or cards of a form or settings page, flowing into columns that fill the page (decision 0012 point 12:
 * tracks of at least 22rem, so a wide screen shows two or three columns). A card or a group of fields is one item and
 * stays whole in one column; give an item `form-grid-wide` to span the row.
 */
</script>

<template>
  <div class="form-grid">
    <slot />
  </div>
</template>
