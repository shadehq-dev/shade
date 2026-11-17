<script setup lang="ts">
/**
 * The component gallery (plan admin-patterns, AP0): development only, mounted by modules/shade-gallery.ts. Shows the
 * Nuxt UI parts and the admin patterns in the current theme; the colour mode switch is here too, so light and dark are
 * one click apart (the screenshot spec takes both).
 */
defineOptions({ name: 'ComponentGallery' })
const { t } = useI18n()
const colorMode = useColorMode()
useHead({ title: () => t('gallery.title') })

const modes = computed(() => (['light', 'dark', 'system'] as const).map(mode => ({
  label: t(`gallery.mode.${mode}`),
  value: mode
})))
</script>

<template>
  <UDashboardPanel id="gallery">
    <template #header>
      <UDashboardNavbar :title="t('gallery.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UFieldGroup role="group" :aria-label="t('gallery.mode.label')">
            <UButton
              v-for="mode in modes"
              :key="mode.value"
              :label="mode.label"
              size="sm"
              variant="outline"
              :color="colorMode.preference === mode.value ? 'primary' : 'neutral'"
              :aria-pressed="colorMode.preference === mode.value"
              :data-testid="`gallery-mode-${mode.value}`"
              @click="colorMode.preference = mode.value"
            />
          </UFieldGroup>
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <div class="flex flex-col gap-10" data-testid="gallery">
        <p class="max-w-2xl text-sm text-muted">
          {{ t('gallery.lead') }}
        </p>
        <h2 class="text-xl font-semibold text-highlighted">
          {{ t('gallery.parts.title') }}
        </h2>
        <GalleryParts />
        <h2 class="text-xl font-semibold text-highlighted">
          {{ t('gallery.patterns.heading') }}
        </h2>
        <GalleryPatterns />
      </div>
    </template>
  </UDashboardPanel>
</template>
