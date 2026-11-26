<script setup lang="ts">
import type { BackgroundWorkStatus } from '@shadestack/core/schema'

/*
 * "Background work is not running" (decision 0004 point 3, decision 0018): on every screen while no worker container
 * has written its heartbeat for two minutes, for every team member; admins also see when the last one came in and
 * from which worker. Never shown on the `all` container role, which runs the background work itself.
 */
const { t } = useI18n()
const status = ref<BackgroundWorkStatus | null>(null)

async function load() {
  // A check that fails (signed out, the API away) shows nothing: this alert is only about the worker.
  status.value = await $fetch<BackgroundWorkStatus>('/api/health/worker', { headers: BACKGROUND_REQUEST }).catch(() => null)
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void load()
  timer = setInterval(() => void load(), 60_000)
})
onBeforeUnmount(() => clearInterval(timer))

const description = computed(() => {
  const value = status.value
  if (!value || value.running) return ''
  const parts = [t('app.backgroundWork.description')]
  if (value.lastSeenAt) parts.push(t('app.backgroundWork.lastSeen', { at: formatDate(value.lastSeenAt), worker: value.worker ?? '' }))
  return parts.join(' ')
})
</script>

<template>
  <UAlert
    v-if="status && !status.running"
    data-testid="background-work-alert"
    role="alert"
    color="error"
    variant="solid"
    icon="i-lucide-triangle-alert"
    :title="t('app.backgroundWork.title')"
    class="fixed bottom-4 right-4 z-50 max-w-md shadow-lg"
  >
    <template #description>
      <p>{{ description }}</p>
      <TechnicalDetails>{{ t('app.backgroundWork.technical') }}</TechnicalDetails>
    </template>
  </UAlert>
</template>
