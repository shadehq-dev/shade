<script setup lang="ts">
/**
 * The Email screen's tabs (decision 0010 points 30 and 31.8): how mail goes out, the wording of core's emails, and
 * plugins' mailing lists. Links, so the address says which one is open. The first two are for admins
 * (`settings.update`); Lists shows addresses, so it needs `private.read`, as the email log does.
 */
const { t } = useI18n()
const route = useRoute()
const can = useCan()
const tabs = computed(() => [
  { label: t('email.tabs.settings'), icon: 'i-lucide-settings', to: '/email', active: route.path === '/email' },
  { label: t('email.tabs.messages'), icon: 'i-lucide-text', to: '/email/messages', active: route.path.startsWith('/email/messages') },
  ...(can('private.read') ? [{ label: t('email.tabs.lists'), icon: 'i-lucide-list', to: '/email/lists', active: route.path.startsWith('/email/lists') }] : [])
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
