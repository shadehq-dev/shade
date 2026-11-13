<script setup lang="ts">
/*
 * "Maintenance mode is on" (decision 0002 point 16.2): on every screen while it is on, for admins, who are the only ones
 * the API still serves; with who switched it on and since when, the message visitors get, and the switch. Asks
 * `GET /api/maintenance` on opening, every 30 seconds and when the window gets focus. A team member the API refuses
 * meanwhile goes to the "back soon" screen.
 */
const { t } = useI18n()
const toast = useToast()
const can = useCan()
const maintenance = useMaintenance()
const switching = ref(false)

async function load() {
  await maintenance.load()
  if (maintenance.closed.value) await navigateTo('/maintenance')
}

onMounted(() => void load())
useIntervalFn(() => void load(), 30_000)
useEventListener(window, 'focus', () => void load())

const state = computed(() => maintenance.state.value)
const description = computed(() => {
  const value = state.value
  if (!value?.on) return ''
  const parts = [value.since ? t('app.maintenance.since', { when: formatDate(value.since), who: value.by ?? '' }) : '']
  parts.push(value.message ? t('app.maintenance.message', { message: value.message }) : t('app.maintenance.noMessage'))
  return parts.filter(Boolean).join(' ')
})

async function switchOff() {
  switching.value = true
  try {
    await maintenance.set(false, null)
    toast.add({ title: t('app.maintenance.switchedOff'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('app.maintenance.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    switching.value = false
  }
}
</script>

<template>
  <UAlert
    v-if="state?.on"
    data-testid="maintenance-banner"
    role="status"
    color="warning"
    variant="solid"
    icon="i-lucide-construction"
    :title="t('app.maintenance.title')"
    class="fixed bottom-4 left-4 z-50 max-w-md shadow-lg"
  >
    <template #description>
      <p class="whitespace-pre-line">
        {{ description }}
      </p>
      <p v-if="state.forced" class="mt-1">
        {{ t('app.maintenance.forced') }}
      </p>
    </template>
    <template v-if="!state.forced && can('maintenance.manage')" #actions>
      <UButton
        :label="t('app.maintenance.switchOff')"
        icon="i-lucide-power"
        color="neutral"
        variant="solid"
        size="sm"
        :loading="switching"
        data-testid="maintenance-switch-off"
        @click="switchOff"
      />
    </template>
  </UAlert>
</template>
