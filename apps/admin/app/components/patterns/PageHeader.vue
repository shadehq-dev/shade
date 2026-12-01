<script setup lang="ts">
/**
 * The top of a page's body (an admin pattern, decision 0012 point 16): what is shown (`title`, a heading below the
 * navbar's page title, so `h2`), a `lead` line, the page's controls in the `actions` slot (beside it on a wide screen,
 * under it on a phone) and an optional `note`, a short reassurance with an icon ("No cookies, no profiles").
 */
withDefaults(defineProps<{ title?: string, lead?: string, note?: string, noteIcon?: string }>(), {
  title: undefined,
  lead: undefined,
  note: undefined,
  noteIcon: 'i-lucide-info'
})
</script>

<template>
  <header class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
    <div class="flex min-w-0 flex-col gap-1">
      <h2 v-if="title" class="text-[28px]/9 font-semibold tracking-[-0.035em] text-highlighted">
        {{ title }}
      </h2>
      <p v-if="lead" class="reading-measure text-sm text-muted">
        {{ lead }}
      </p>
      <p v-if="note" class="flex items-center gap-1.5 text-xs text-muted">
        <UIcon :name="noteIcon" class="size-4 shrink-0" aria-hidden="true" />
        <span>{{ note }}</span>
      </p>
    </div>
    <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
      <slot name="actions" />
    </div>
  </header>
</template>
