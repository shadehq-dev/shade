<script setup lang="ts">
/**
 * Reviews and AI changes, one queue in two tabs (navigation rework N1): the sidebar has one entry, Reviews, and each
 * screen shows these tabs under its title, as links, so the address says which one is open.
 */
const { t } = useI18n()
const route = useRoute()
const tabs = computed(() => [
  { label: t('app.nav.reviews'), icon: 'i-lucide-list-checks', to: '/reviews' },
  { label: t('app.nav.aiChanges'), icon: 'i-lucide-sparkles', to: '/ai-changes' }
].map(tab => ({ ...tab, active: route.path === tab.to })))
</script>

<template>
  <UDashboardToolbar>
    <UNavigationMenu
      :items="tabs"
      highlight
      class="-mx-1 flex-1"
      :aria-label="t('app.nav.reviewQueue')"
      data-testid="review-tabs"
    />
  </UDashboardToolbar>
</template>
