<script setup lang="ts">
/** `SectionLabel`: as a paragraph and as a heading above a card's content. */
const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col gap-4">
    <SectionLabel>{{ t('gallery.patterns.sectionLabel.work') }}</SectionLabel>
    <SectionLabel>{{ t('gallery.patterns.sectionLabel.settings') }}</SectionLabel>
    <UCard>
      <SectionLabel as="h4">
        {{ t('gallery.patterns.sectionLabel.eyebrow') }}
      </SectionLabel>
      <p class="mt-1 text-sm">
        {{ t('gallery.patterns.sectionLabel.body') }}
      </p>
    </UCard>
  </div>
</template>
