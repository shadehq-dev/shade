<script setup lang="ts">
const { t } = useI18n()

useSeoMeta({ title: () => t('app.dashboard.title') })

const can = useCan()
const { user } = useSession()

/**
 * Overview for editors: a greeting, quick actions, and the plugins' cards (PluginWidgets, decision 0056): the website
 * plugin's pages waiting to be published and its site's deploys among them (decision 0059).
 */
const greeting = computed(() => {
  const hour = new Date().getHours()
  const part = hour < 12 ? t('app.dashboard.greeting.morning') : hour < 18 ? t('app.dashboard.greeting.afternoon') : t('app.dashboard.greeting.evening')
  const first = user.value?.name.split(' ')[0]
  return first ? t('app.dashboard.greeting.withName', { greeting: part, name: first }) : part
})

const quickActions = computed(() => [
  { label: t('app.dashboard.actions.mediaLibrary'), icon: 'i-lucide-image', to: '/media', show: can('media.read') },
  { label: t('app.dashboard.actions.formSubmissions'), icon: 'i-lucide-inbox', to: '/form-submissions', show: can('collections.forms.read') }
].filter(action => action.show))
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar :title="t('app.dashboard.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 class="text-xl font-semibold text-highlighted">
            {{ greeting }}
          </h1>
          <p class="text-sm text-muted">
            {{ t('app.dashboard.intro') }}
          </p>
        </div>

        <div v-if="quickActions.length" class="flex flex-wrap gap-2">
          <UButton
            v-for="action in quickActions"
            :key="action.label"
            :label="action.label"
            :icon="action.icon"
            :to="action.to"
            color="neutral"
            variant="outline"
          />
        </div>

        <!-- The plugins' cards (decision 0056), each on its own: a failing one leaves the rest working. -->
        <PluginWidgets />
      </div>
    </template>
  </UDashboardPanel>
</template>
