<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import { galleryPatterns } from '../patterns'

/** The patterns section: every registered pattern's demo, or a note while there are none (patterns/index.ts). */
const { t } = useI18n()
const patterns = galleryPatterns.map(pattern => ({ ...pattern, component: defineAsyncComponent(pattern.demo) }))
</script>

<template>
  <div class="flex flex-col gap-10">
    <GallerySection
      v-for="pattern in patterns"
      :id="`pattern-${pattern.id}`"
      :key="pattern.id"
      :title="t(pattern.title)"
    >
      <component :is="pattern.component" />
    </GallerySection>
    <GallerySection v-if="!patterns.length" id="patterns" :title="t('gallery.patterns.title')">
      <p class="text-sm text-muted" data-testid="gallery-patterns-empty">
        {{ t('gallery.patterns.empty') }}
      </p>
    </GallerySection>
  </div>
</template>
