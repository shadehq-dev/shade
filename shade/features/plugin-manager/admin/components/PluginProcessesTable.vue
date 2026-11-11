<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { ProcessStatusView } from '../../shared/processes'

/**
 * A plugin's processes on every worker (decision 0010 point 16; plugin platform design §5 item 5), inside its card:
 * process, mode, worker, state, restarts and the last error with its time, and a Restart button for admins
 * (`plugins.manage`), which restarts the process on every worker that has it (a failed one starts again with its
 * restarts at 0). Its rows come from the Plugins page (`GET /api/plugins/processes`, refreshed every 10 seconds while
 * the page is open); a worker that is gone shows only while no current worker has the process, marked as not seen.
 */
const props = defineProps<{ plugin: string, rows: ProcessStatusView[] }>()
const emit = defineEmits<{ restarted: [] }>()

const { t } = useI18n()
const toast = useToast()
const can = useCan()
const manage = computed(() => can('plugins.manage'))
const busy = ref<string | null>(null)

/** The current workers' rows, and a gone worker's only for a process no current worker has. */
const shown = computed(() => {
  const current = new Set(props.rows.filter(row => row.seen).map(row => row.process))
  return props.rows.filter(row => row.seen || !current.has(row.process))
})

/** The first row of each process: its Restart button, which restarts it on every worker. */
const firsts = computed(() => new Set(shown.value.filter((row, index) => shown.value.findIndex(other => other.process === row.process) === index).map(row => `${row.process} ${row.holder}`)))

const STATUS_COLORS = { running: 'success', starting: 'warning', backoff: 'warning', failed: 'error', stopped: 'neutral' } as const

const columns: TableColumn<ProcessStatusView>[] = [
  { accessorKey: 'process', header: () => t('pluginManager.processes.columns.process') },
  { accessorKey: 'mode', header: () => t('pluginManager.processes.columns.mode') },
  { accessorKey: 'holder', header: () => t('pluginManager.processes.columns.holder') },
  { accessorKey: 'status', header: () => t('pluginManager.processes.columns.status') },
  { accessorKey: 'restarts', header: () => t('pluginManager.processes.columns.restarts') },
  { accessorKey: 'lastError', header: () => t('pluginManager.processes.columns.lastError') },
  { id: 'actions' }
]

/** The note beside the state, in the admin's language where SHADE wrote it. */
function noteOf(row: ProcessStatusView): string | null {
  if (!row.note) return null
  const standby = /^standby on (.+)$/.exec(row.note)
  if (standby) return t('pluginManager.processes.standby', { holder: standby[1] })
  if (row.note === 'standby') return t('pluginManager.processes.standbyAlone')
  if (row.note.startsWith('lease lost')) return t('pluginManager.processes.leaseLost')
  return row.note
}

async function restart(row: ProcessStatusView) {
  busy.value = row.process
  try {
    await $fetch(`/api/plugins/processes/${encodeURIComponent(row.plugin)}/${encodeURIComponent(row.process)}/restart`, { method: 'POST' })
    toast.add({ title: t('pluginManager.processes.restarted', { process: row.process }), color: 'success' })
    emit('restarted')
  } catch (error) {
    toast.add({ title: t('pluginManager.processes.restartFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="flex flex-col gap-1" :data-testid="`plugin-processes-${plugin}`">
    <h3 class="text-sm font-medium text-highlighted">
      {{ t('pluginManager.processes.title') }}
    </h3>
    <UTable
      :data="shown"
      :columns="columns"
      :empty="t('pluginManager.processes.none')"
      class="text-sm"
    >
      <template #process-cell="{ row }">
        <code class="text-xs">{{ row.original.process }}</code>
      </template>
      <template #mode-cell="{ row }">
        {{ row.original.mode === 'singleton' ? t('pluginManager.processes.mode.singleton') : t('pluginManager.processes.mode.perInstance') }}
      </template>
      <template #holder-cell="{ row }">
        <span class="text-xs text-muted">{{ row.original.holder }}</span>
        <span v-if="!row.original.seen" class="block text-xs text-warning">
          {{ t('pluginManager.processes.notSeen', { date: formatDate(row.original.updatedAt) }) }}
        </span>
      </template>
      <template #status-cell="{ row }">
        <div class="flex flex-col items-start gap-0.5">
          <UBadge
            :label="t(`pluginManager.processes.status.${row.original.status}`)"
            :color="STATUS_COLORS[row.original.status]"
            variant="subtle"
            :data-testid="`plugin-process-status-${plugin}-${row.original.process}`"
          />
          <span v-if="noteOf(row.original)" class="text-xs text-muted">{{ noteOf(row.original) }}</span>
          <ul v-if="row.original.connections.length" class="text-xs text-muted" :data-testid="`plugin-process-connections-${plugin}-${row.original.process}`">
            <li v-for="(connection, index) in row.original.connections" :key="index">
              {{ t('pluginManager.processes.connection.line', { kind: t(`pluginManager.processes.connection.kind.${connection.kind}`), target: connection.target, state: t(`pluginManager.processes.connection.state.${connection.state}`) }) }}<template v-if="connection.reconnects > 0">
                ({{ t('pluginManager.processes.connection.attempts', { count: connection.reconnects }) }})
              </template>
              <span v-if="connection.lastError" class="block whitespace-normal">{{ connection.lastError }}</span>
            </li>
          </ul>
        </div>
      </template>
      <template #lastError-cell="{ row }">
        <span v-if="row.original.lastError" class="block max-w-xs text-xs whitespace-normal text-muted" :data-testid="`plugin-process-error-${plugin}-${row.original.process}`">
          {{ row.original.lastError }}<template v-if="row.original.lastErrorAt"> ({{ formatDate(row.original.lastErrorAt) }})</template>
        </span>
      </template>
      <template #actions-cell="{ row }">
        <UButton
          v-if="manage && firsts.has(`${row.original.process} ${row.original.holder}`)"
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-rotate-ccw"
          :label="t('pluginManager.processes.restart')"
          :loading="busy === row.original.process"
          :aria-label="t('pluginManager.processes.restartLabel', { process: row.original.process })"
          :data-testid="`plugin-process-restart-${plugin}-${row.original.process}`"
          @click="restart(row.original)"
        />
      </template>
    </UTable>
  </div>
</template>
