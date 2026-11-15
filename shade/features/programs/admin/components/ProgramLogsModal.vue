<script setup lang="ts">
import type { ProgramLogs, ProgramMetrics, ProgramMetricSample } from '../../shared/programs'

/**
 * A program's log and use on the host (decision 0002 point 14; shade-services plan step H6), for whoever may see the programs
 * (`programs.read`): the last lines it and the host wrote about it (starts, failures, egress decisions, calls), and its
 * use from the samples of the last day: the latest, and the highest CPU and memory. Read again with **Refresh**.
 */
const props = defineProps<{ name: string }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const path = computed(() => `/api/programs/${encodeURIComponent(props.name)}`)
const { data: logs, error: logsError, pending: logsPending, refresh: refreshLogs } = await useFetch<ProgramLogs>(() => `${path.value}/logs`, { query: { lines: 200 }, default: () => ({ lines: [] }) })
const { data: metrics, error: metricsError, refresh: refreshMetrics } = await useFetch<ProgramMetrics>(() => `${path.value}/metrics`, { default: () => ({ samples: [] }) })

async function refresh() {
  await Promise.all([refreshLogs(), refreshMetrics()])
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024))
const latest = computed<ProgramMetricSample | undefined>(() => metrics.value.samples.at(-1))
const peaks = computed(() => {
  const samples = metrics.value.samples
  if (!samples.length) return null
  return {
    cpu: Math.max(...samples.map(sample => sample.cpuPercent)),
    memory: Math.max(...samples.map(sample => sample.memoryBytes))
  }
})
</script>

<template>
  <UModal v-model:open="open" :title="t('programs.logs.title', { name })" :ui="{ content: 'sm:max-w-4xl' }">
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="program-logs">
        <section class="flex flex-col gap-2" data-testid="program-metrics">
          <h3 class="font-medium text-highlighted">
            {{ t('programs.logs.use') }}
          </h3>
          <UAlert
            v-if="metricsError"
            color="error"
            variant="subtle"
            :description="apiErrorMessage(metricsError)"
          />
          <p v-else-if="!latest" class="text-muted">
            {{ t('programs.logs.noSamples') }}
          </p>
          <dl v-else class="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            <div>
              <dt class="text-muted">
                {{ t('programs.logs.cpu') }}
              </dt>
              <dd>{{ t('programs.logs.cpuValue', { now: latest.cpuPercent.toFixed(1), peak: peaks!.cpu.toFixed(1) }) }}</dd>
            </div>
            <div>
              <dt class="text-muted">
                {{ t('programs.logs.memory') }}
              </dt>
              <dd>{{ t('programs.logs.memoryValue', { now: megabytes(latest.memoryBytes), limit: megabytes(latest.memoryLimitBytes), peak: megabytes(peaks!.memory) }) }}</dd>
            </div>
            <div>
              <dt class="text-muted">
                {{ t('programs.logs.pids') }}
              </dt>
              <dd>{{ latest.pids }}</dd>
            </div>
            <div>
              <dt class="text-muted">
                {{ t('programs.logs.network') }}
              </dt>
              <dd>{{ t('programs.logs.networkValue', { received: megabytes(latest.netRxBytes), sent: megabytes(latest.netTxBytes) }) }}</dd>
            </div>
            <div>
              <dt class="text-muted">
                {{ t('programs.logs.sampled') }}
              </dt>
              <dd>{{ formatDate(latest.at) }}</dd>
            </div>
          </dl>
        </section>

        <section class="flex flex-col gap-2">
          <h3 class="font-medium text-highlighted">
            {{ t('programs.logs.lines') }}
          </h3>
          <UAlert
            v-if="logsError"
            color="error"
            variant="subtle"
            :description="apiErrorMessage(logsError)"
          />
          <p v-else-if="!logs.lines.length && !logsPending" class="text-muted">
            {{ t('programs.logs.noLines') }}
          </p>
          <pre
            v-else
            class="max-h-96 overflow-auto rounded bg-elevated p-3 text-xs whitespace-pre-wrap break-all"
            data-testid="program-log-lines"
          >{{ logs.lines.join('\n') }}</pre>
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-refresh-cw"
          :label="t('programs.logs.refresh')"
          :loading="logsPending"
          data-testid="program-logs-refresh"
          @click="refresh"
        />
        <UButton :label="t('common.actions.close')" @click="open = false" />
      </div>
    </template>
  </UModal>
</template>
