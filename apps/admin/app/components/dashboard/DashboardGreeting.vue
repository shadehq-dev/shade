<script setup lang="ts">
/** Core's first dashboard module (decision 0009 point 22): a greeting by the time of day and the editor's quick actions. */
const { t } = useI18n()
const can = useCan()
const { user } = useSession()

const greeting = computed(() => {
  const hour = new Date().getHours()
  const part = hour < 12 ? t('app.dashboard.greeting.morning') : hour < 18 ? t('app.dashboard.greeting.afternoon') : t('app.dashboard.greeting.evening')
  const first = user.value?.name.split(' ')[0]
  return first ? t('app.dashboard.greeting.withName', { greeting: part, name: first }) : part
})

const { offFeatures } = usePluginSwitch()
const quickActions = computed(() => [
  { label: t('app.dashboard.actions.mediaLibrary'), icon: 'i-lucide-image', to: '/media', show: can('media.read') },
  { label: t('app.dashboard.actions.formSubmissions'), icon: 'i-lucide-inbox', to: '/form-submissions', show: can('collections.forms.read') && !offFeatures.value.includes('forms') }
].filter(action => action.show))
</script>

<template>
  <div class="flex flex-col gap-4" data-testid="dashboard-greeting">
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
  </div>
</template>
