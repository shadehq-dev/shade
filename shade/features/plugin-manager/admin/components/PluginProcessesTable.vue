<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

/**
 * Plugins' processes on every worker (decision 0010 point 16): process, mode, worker, status, restarts and the last
 * error with its time; a Restart button for a failed one (`plugins.manage`). Scaffold (plugin platform, Phase 3):
 * markup only, not mounted yet.
 */
const { t } = useI18n()
const can = useCan()
const manage = computed(() => can('plugins.manage'))

/** A row of `GET /api/plugins/processes` (`ProcessStatusView`, server/process-status.ts). */
interface ProcessRow {
  plugin: string
  process: string
  holder: string
  mode: 'singleton' | 'per-instance'
  status: 'starting' | 'running' | 'backoff' | 'failed' | 'stopped'
  restarts: number
  lastError: string | null
  lastErrorAt: string | null
}

// TODO(Dimitri): `useFetch<ProcessRow[]>('/api/plugins/processes')`, refreshed every 10 s while the page is open
// (plugin platform design §5 item 5).
const processes = ref<ProcessRow[]>([])

const STATUS_COLORS = { running: 'success', starting: 'warning', backoff: 'warning', failed: 'error', stopped: 'neutral' } as const

const columns: TableColumn<ProcessRow>[] = [
  { accessorKey: 'process', header: () => t('plugins.processes.columns.process') },
  { accessorKey: 'mode', header: () => t('plugins.processes.columns.mode') },
  { accessorKey: 'holder', header: () => t('plugins.processes.columns.holder') },
  { accessorKey: 'status', header: () => t('plugins.processes.columns.status') },
  { accessorKey: 'restarts', header: () => t('plugins.processes.columns.restarts') },
  { accessorKey: 'lastError', header: () => t('plugins.processes.columns.lastError') },
  { id: 'actions' }
]

// TODO(Dimitri): `POST` the restart for `plugins.manage` (`requestProcessRestart`), then refresh (plugin platform design
// §5 item 5).
function restart(row: ProcessRow) {
  void row
}
</script>

<template>
  <UTable :data="processes" :columns="columns" :empty="t('plugins.processes.none')">
    <template #process-cell="{ row }">
      {{ row.original.plugin }} · {{ row.original.process }}
    </template>
    <template #mode-cell="{ row }">
      {{ row.original.mode === 'singleton' ? t('plugins.processes.mode.singleton') : t('plugins.processes.mode.perInstance') }}
    </template>
    <template #status-cell="{ row }">
      <UBadge :label="t(`plugins.processes.status.${row.original.status}`)" :color="STATUS_COLORS[row.original.status]" variant="subtle" />
    </template>
    <template #lastError-cell="{ row }">
      <span v-if="row.original.lastError" class="text-muted">
        {{ row.original.lastError }}<template v-if="row.original.lastErrorAt"> ({{ formatDate(row.original.lastErrorAt) }})</template>
      </span>
    </template>
    <template #actions-cell="{ row }">
      <UButton
        v-if="manage && row.original.status === 'failed'"
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-lucide-rotate-ccw"
        :label="t('plugins.processes.restart')"
        @click="restart(row.original)"
      />
    </template>
  </UTable>
</template>
