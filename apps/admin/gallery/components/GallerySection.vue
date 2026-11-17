<script setup lang="ts">
/** One section of the gallery: a title and its parts; the screenshot spec takes one image per section. */
defineProps<{ id: string, title: string, lead?: string }>()
</script>

<template>
  <section
    :id="id"
    :data-testid="`gallery-${id}`"
    :aria-labelledby="`${id}-title`"
    class="flex scroll-mt-4 flex-col gap-4"
  >
    <header>
      <h3 :id="`${id}-title`" class="text-lg font-semibold text-highlighted">
        {{ title }}
      </h3>
      <p v-if="lead" class="text-sm text-muted">
        {{ lead }}
      </p>
    </header>
    <div class="flex flex-col gap-6 rounded-lg border border-default bg-default p-4 sm:p-6">
      <slot />
    </div>
  </section>
</template>
