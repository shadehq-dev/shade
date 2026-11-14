<script setup lang="ts">
/**
 * The Email screen's two tabs (decision 0010 point 30): how mail goes out, and the wording of core's emails. Links, so the
 * address says which one is open. Both pages are for admins (`settings.update`).
 */
const { t } = useI18n()
const route = useRoute()
const tabs = computed(() => [
  { label: t('email.tabs.settings'), icon: 'i-lucide-settings', to: '/email', active: route.path === '/email' },
  { label: t('email.tabs.messages'), icon: 'i-lucide-text', to: '/email/messages', active: route.path.startsWith('/email/messages') }
])
</script>

<template>
  <UDashboardToolbar>
    <UNavigationMenu
      :items="tabs"
      highlight
      class="-mx-1 flex-1"
      :aria-label="t('email.title')"
      data-testid="email-tabs"
    />
  </UDashboardToolbar>
</template>
