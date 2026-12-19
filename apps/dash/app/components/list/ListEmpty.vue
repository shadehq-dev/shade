<script setup lang="ts">
/**
 * What an empty list says (frontend plan step 4), in `UTable`'s `#empty` slot so a table shows one empty state, or on
 * its own for lists that are not tables. Put buttons in the default slot.
 */
defineProps<{ icon: string, title?: string, description?: string }>()
</script>

<template>
  <UEmpty
    :icon="icon"
    :title="title"
    :description="description"
    variant="naked"
  >
    <template v-if="$slots.default" #actions>
      <slot />
    </template>
  </UEmpty>
</template>
