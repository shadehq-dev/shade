<script setup lang="ts">
import type { DataMigrationState, DataMigrationView } from '../../shared'

/**
 * Settings card: the background data migrations (decision 0002 point 6.1), the work on stored data a release or a plugin
 * needs done once, which the worker runs a batch at a time. Each task's state, how far it got and its last error, with
 * Pause and Resume, and Retry for a failed one (POST /api/data-migrations/:id/<verb>, audited). Admins only
 * (`features.manage`). Looks again every 2 seconds while a task is pending or running.
 */
const { t } = useI18n()
const toast = useToast()

const { data, refresh } = await useFetch<DataMigrationView[]>('/api/data-migrations', { default: () => [] })
const acting = ref<string | null>(null)

/** Each state's icon: the badge itself stays neutral, so its text keeps its contrast on the card. */
const ICONS: Record<DataMigrationState, string> = {
  pending: 'i-lucide-clock',
  running: 'i-lucide-loader',
  done: 'i-lucide-circle-check',
  failed: 'i-lucide-circle-x',
  paused: 'i-lucide-circle-pause'
}

/** The progress bar's colour by state. */
const BAR: Record<DataMigrationState, 'primary' | 'info' | 'success' | 'error' | 'warning'> = {
  pending: 'primary',
  running: 'info',
  done: 'success',
  failed: 'error',
  paused: 'warning'
}

/** How far a task got: "120 of 400 (30 %)", or the count alone when it never said how many there are. */
const progressOf = (task: DataMigrationView) => task.total === null
  ? t('dataMigrations.processed', { processed: task.processed }, task.processed)
  : t('dataMigrations.processedOf', { processed: task.processed, total: task.total, percent: task.total ? Math.min(100, Math.floor(task.processed * 100 / task.total)) : 100 })

async function act(task: DataMigrationView, verb: 'pause' | 'resume' | 'retry') {
  acting.value = task.id
  try {
    const changed = await $fetch<DataMigrationView>(`/api/data-migrations/${encodeURIComponent(task.id)}/${verb}`, { method: 'POST' })
    data.value = data.value.map(other => (other.id === changed.id ? changed : other))
  } catch (error) {
    toast.add({ title: t(`dataMigrations.${verb}Failed`), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    acting.value = null
  }
}

let looking: ReturnType<typeof setInterval> | undefined
watch(() => data.value.some(task => task.state === 'pending' || task.state === 'running'), (busy) => {
  clearInterval(looking)
  if (busy) looking = setInterval(() => void refresh(), 2000)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(looking))
</script>

<template>
  <UPageCard
    :title="t('dataMigrations.title')"
    :description="t('dataMigrations.description')"
    variant="subtle"
    data-testid="data-migrations"
  >
    <p v-if="!data.length" class="text-sm text-muted">
      {{ t('dataMigrations.none') }}
    </p>
    <ul v-else class="flex flex-col gap-4" :aria-label="t('dataMigrations.title')">
      <li
        v-for="task in data"
        :key="task.id"
        class="flex flex-col gap-2 text-sm"
        :data-testid="`data-migration-${task.id}`"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium text-highlighted break-all">{{ task.id }}</span>
          <UBadge
            :label="t(`dataMigrations.states.${task.state}`)"
            :icon="ICONS[task.state]"
            color="neutral"
            variant="subtle"
            size="sm"
            :data-testid="`data-migration-state-${task.id}`"
          />
          <span class="text-muted">{{ t('dataMigrations.version', { version: task.version }) }}</span>
        </div>
        <UProgress
          v-if="task.total"
          :model-value="Math.min(task.processed, task.total)"
          :max="task.total"
          size="sm"
          :color="BAR[task.state]"
          :get-value-label="() => t('dataMigrations.progressLabel', { task: task.id })"
        />
        <p class="text-muted" role="status" :data-testid="`data-migration-progress-${task.id}`">
          {{ progressOf(task) }}
          <template v-if="task.finishedAt && task.state === 'done'">
            {{ t('dataMigrations.finishedAt', { at: formatDate(task.finishedAt) }) }}
          </template>
        </p>
        <UAlert
          v-if="task.lastError"
          :color="task.state === 'failed' ? 'error' : 'warning'"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="task.state === 'failed' ? t('dataMigrations.failedTitle', { attempts: task.attempts }) : t('dataMigrations.retryingTitle', { attempts: task.attempts })"
          :description="task.lastError"
          :data-testid="`data-migration-error-${task.id}`"
        />
        <div class="flex gap-2">
          <UButton
            v-if="task.state === 'pending' || task.state === 'running'"
            :label="t('dataMigrations.pause')"
            :aria-label="t('dataMigrations.pauseTask', { task: task.id })"
            icon="i-lucide-pause"
            color="neutral"
            variant="outline"
            size="sm"
            :loading="acting === task.id"
            :disabled="!!acting"
            :data-testid="`data-migration-pause-${task.id}`"
            @click="act(task, 'pause')"
          />
          <UButton
            v-if="task.state === 'paused'"
            :label="t('dataMigrations.resume')"
            :aria-label="t('dataMigrations.resumeTask', { task: task.id })"
            icon="i-lucide-play"
            color="neutral"
            variant="outline"
            size="sm"
            :loading="acting === task.id"
            :disabled="!!acting"
            :data-testid="`data-migration-resume-${task.id}`"
            @click="act(task, 'resume')"
          />
          <UButton
            v-if="task.state === 'failed'"
            :label="t('dataMigrations.retry')"
            :aria-label="t('dataMigrations.retryTask', { task: task.id })"
            icon="i-lucide-rotate-ccw"
            color="neutral"
            variant="outline"
            size="sm"
            :loading="acting === task.id"
            :disabled="!!acting"
            :data-testid="`data-migration-retry-${task.id}`"
            @click="act(task, 'retry')"
          />
        </div>
      </li>
    </ul>
  </UPageCard>
</template>
