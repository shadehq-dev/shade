<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { HostedProgram, ProgramHostState, ProgramView } from '../../shared/programs'

/**
 * The client's programs (decision 0002 point 14; programs host plan step H2): an admin pastes a program's declaration
 * (`program.json`), reviews what it asks for, approves it after signing in again, and, without a host, copies its token,
 * shown once. Revoking takes the token away at once and takes the program off the host. With a host (shade-programs
 * plan steps H5 and H6), each program's state there, Start (which gives it a new token through the host) and Stop, and
 * its log and use (**Logs**, `programs.read`). Admins only (`programs.read`, `programs.manage`).
 */

definePageMeta({ can: 'programs.read' })
const { t } = useI18n()
useSeoMeta({ title: () => t('programs.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const toast = useToast()
const can = useCan()

const { data: programs, error, refresh: refreshPrograms } = await useFetch<ProgramView[]>('/api/programs', { default: () => [] })
const { data: host, refresh: refreshHost } = await useAsyncData('programs-host', () => $fetch<ProgramHostState>('/api/programs/host'), { default: (): ProgramHostState => ({ configured: false }) })
/** What the screen says about the host: nothing while it answers. */
const hostNote = computed(() => !host.value.configured ? { kind: 'none' as const } : !host.value.reachable ? { kind: 'unreachable' as const, error: host.value.error } : null)

/** The list and the host's state again, after a change. */
async function refresh() {
  await Promise.all([refreshPrograms(), refreshHost()])
}

/** A program as the host has it: undefined when there is no host or it is not reachable, null when it is not there. */
function onHost(name: string): HostedProgram | null | undefined {
  const state = host.value
  if (!state.configured || !state.reachable) return undefined
  return state.programs[name] ?? null
}

// While a program is getting or scanning its image, the host's state is read again every few seconds.
const busyOnHost = computed(() => {
  const state = host.value
  return state.configured && state.reachable && Object.values(state.programs).some(program => ['pulling', 'scanning', 'restarting'].includes(program.status))
})
let polling: ReturnType<typeof setInterval> | undefined
watch(busyOnHost, (busy) => {
  if (busy && !polling) polling = setInterval(() => void refreshHost(), 3000)
  if (!busy && polling) {
    clearInterval(polling)
    polling = undefined
  }
}, { immediate: true })
onBeforeUnmount(() => clearInterval(polling))

// ─── adding a declaration ────────────────────────────────────────────────────────────────────────────────────

const formOpen = ref(false)
const pasted = ref('')
/** What is wrong with the pasted declaration, one line per problem. */
const problems = ref<string[]>([])

function openForm() {
  pasted.value = ''
  problems.value = []
  formOpen.value = true
}

const { busy: registering, run: register } = useApiAction(async () => {
  problems.value = []
  let declaration: unknown
  try {
    declaration = JSON.parse(pasted.value)
  } catch {
    problems.value = [t('programs.notJson')]
    return
  }
  try {
    const program = await $fetch<ProgramView>('/api/programs', { method: 'POST', body: { declaration } })
    toast.add({ title: t('programs.registered', { name: program.name }), color: 'success' })
    formOpen.value = false
    await refresh()
  } catch (failure) {
    const issues = apiErrorOf(failure)?.issues ?? []
    if (!issues.length) throw failure
    problems.value = issues.map(issue => `${issue.path ? `${issue.path}: ` : ''}${keyedServerMessage(issue.message, issue)}`)
  }
}, { failed: 'programs.registerFailed' })

// ─── approving and revoking ─────────────────────────────────────────────────────────────────────────────────

/** The program whose approval dialog is open. */
const reviewing = ref<ProgramView | null>(null)

async function approved() {
  reviewing.value = null
  await refresh()
}

const { run: revoke } = useConfirmedAction<ProgramView>({
  confirm: program => ({
    title: t('programs.revokeTitle', { name: program.name }),
    description: t('programs.revokeDescription'),
    confirmLabel: t('programs.revoke'),
    danger: true
  }),
  request: async (program) => {
    await $fetch(`/api/programs/${encodeURIComponent(program.name)}/revoke`, { method: 'POST' })
  },
  done: program => t('programs.revoked', { name: program.name }),
  failed: () => t('programs.revokeFailed'),
  refresh
})

/** The program whose log and use are open. */
const watching = ref<string | null>(null)

// ─── starting and stopping on the host ───────────────────────────────────────────────────────────────────────

/**
 * The program being started or stopped. A stop is answered once its container stopped (up to `docker stop`'s ten
 * seconds), and until then the host's state on screen is the one from before: its button says it is working.
 */
const changing = ref<string | null>(null)

async function startOrStop(program: ProgramView, action: 'start' | 'stop') {
  if (changing.value) return
  changing.value = program.name
  try {
    await $fetch(`/api/programs/${encodeURIComponent(program.name)}/${action}`, { method: 'POST' })
    toast.add({ title: t(action === 'start' ? 'programs.host.started' : 'programs.host.stopped', { name: program.name }), color: 'success' })
  } catch (failure) {
    toast.add({ title: t(action === 'start' ? 'programs.host.startFailed' : 'programs.host.stopFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
  try {
    await refresh()
  } finally {
    changing.value = null
  }
}

const statusColor = { pending: 'warning', approved: 'success', revoked: 'neutral' } as const
const hostColor = { pulling: 'info', scanning: 'info', running: 'success', restarting: 'warning', failed: 'error', stopped: 'neutral' } as const

const columns = computed<TableColumn<ProgramView>[]>(() => [
  {
    accessorKey: 'name',
    header: t('programs.columns.program'),
    cell: ({ row }) => h('div', { class: 'flex flex-col gap-0.5 min-w-0' }, [
      h('span', { class: 'font-medium' }, row.original.name),
      h('span', { class: 'text-xs text-muted' }, row.original.description)
    ])
  },
  {
    accessorKey: 'imageDigest',
    header: t('programs.columns.image'),
    cell: ({ row }) => h('code', { class: 'text-xs break-all', title: row.original.declaration.image }, `${row.original.imageDigest.slice(0, 19)}…`)
  },
  {
    id: 'uses',
    header: t('programs.columns.uses'),
    cell: ({ row }) => {
      const uses = row.original.declaration.capabilities.uses ?? []
      return uses.length ? h('span', { class: 'text-sm' }, uses.join(', ')) : h('span', { class: 'text-sm text-muted' }, t('programs.noUses'))
    }
  },
  {
    accessorKey: 'status',
    header: t('programs.columns.status'),
    cell: ({ row }) => {
      const program = row.original
      return h('div', { class: 'flex flex-col items-start gap-1' }, [
        h(UBadge, { color: statusColor[program.status], variant: 'subtle' }, () => t(`programs.status.${program.status}`)),
        program.status === 'approved' && program.approvedAt
          ? h('span', { class: 'text-xs text-muted' }, program.approvedBy
              ? t('programs.approvedBy', { name: program.approvedBy, date: formatDate(program.approvedAt) })
              : t('programs.approvedOn', { date: formatDate(program.approvedAt) }))
          : null,
        program.tokenStopped
          ? h('span', { 'class': 'text-xs text-warning', 'data-testid': 'program-token-stopped' }, t('programs.tokenStopped'))
          : null
      ])
    }
  },
  {
    id: 'host',
    header: t('programs.host.column'),
    cell: ({ row }) => {
      const program = row.original
      const hosted = onHost(program.name)
      if (hosted === undefined || (program.status !== 'approved' && !hosted)) return null
      if (!hosted) return h('span', { 'class': 'text-sm text-muted', 'data-testid': `program-host-${program.name}` }, t('programs.host.notOnHost'))
      return h('div', { 'class': 'flex flex-col items-start gap-1', 'data-testid': `program-host-${program.name}` }, [
        h(UBadge, { color: hostColor[hosted.status], variant: 'subtle' }, () => t(`programs.host.status.${hosted.status}`)),
        h('span', { class: 'text-xs text-muted' }, t(`programs.host.isolation.${hosted.isolation}`)),
        hosted.restarts ? h('span', { class: 'text-xs text-muted' }, t('programs.host.restarts', { count: hosted.restarts })) : null,
        hosted.error ? h('span', { class: 'text-xs text-error break-words' }, hosted.error) : null,
        program.status === 'revoked' ? h('span', { class: 'text-xs text-warning' }, t('programs.host.stillOnHost')) : null
      ])
    }
  },
  {
    id: 'actions',
    cell: ({ row }) => {
      const program = row.original
      const hosted = onHost(program.name)
      // Its log and use, for whoever may see the programs, while the host has it.
      const logsButton = hosted ? h(UButton, { 'label': t('programs.logs.open'), 'icon': 'i-lucide-scroll-text', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('programs.logs.open')}: ${program.name}`, 'data-testid': `program-logs-${program.name}`, 'onClick': () => (watching.value = program.name) }) : null
      if (!can('programs.manage')) return logsButton ? h('div', { class: 'text-right' }, logsButton) : null
      if (program.status === 'pending') {
        return h('div', { class: 'text-right' }, h(UButton, { 'label': t('programs.review'), 'size': 'sm', 'aria-label': `${t('programs.review')}: ${program.name}`, 'data-testid': `program-review-${program.name}`, 'onClick': () => (reviewing.value = program) }))
      }
      const revokeButton = h(UButton, { 'label': t('programs.revoke'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('programs.revoke')}: ${program.name}`, 'data-testid': `program-revoke-${program.name}`, 'onClick': () => revoke(program) })
      if (program.status === 'approved') {
        const running = hosted && ['pulling', 'scanning', 'running', 'restarting'].includes(hosted.status)
        const hostButton = hosted === undefined
          ? null
          : running
            ? h(UButton, { 'label': t('programs.host.stop'), 'color': 'neutral', 'variant': 'outline', 'size': 'sm', 'aria-label': `${t('programs.host.stop')}: ${program.name}`, 'data-testid': `program-stop-${program.name}`, 'loading': changing.value === program.name, 'onClick': () => startOrStop(program, 'stop') })
            : h(UButton, { 'label': t('programs.host.start'), 'size': 'sm', 'aria-label': `${t('programs.host.start')}: ${program.name}`, 'data-testid': `program-start-${program.name}`, 'loading': changing.value === program.name, 'onClick': () => startOrStop(program, 'start') })
        return h('div', { class: 'flex justify-end gap-2' }, [logsButton, hostButton, revokeButton])
      }
      // Revoked, but the host could not take it off then: revoking again does.
      if (program.status === 'revoked' && hosted) return h('div', { class: 'flex justify-end gap-2' }, [logsButton, revokeButton])
      return null
    }
  }
])
</script>

<template>
  <UDashboardPanel id="programs">
    <template #header>
      <UDashboardNavbar :title="t('programs.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('programs.manage')"
            :label="t('programs.add')"
            icon="i-lucide-plus"
            data-testid="programs-add"
            @click="openForm"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UAlert
        icon="i-lucide-info"
        color="neutral"
        variant="subtle"
      >
        <template #description>
          <p>{{ t('programs.info') }}</p>
          <TechnicalDetails>{{ t('programs.infoTechnical') }}</TechnicalDetails>
        </template>
      </UAlert>
      <UAlert
        v-if="hostNote?.kind === 'none'"
        icon="i-lucide-server-off"
        color="warning"
        variant="subtle"
        data-testid="programs-no-host"
      >
        <template #description>
          <p>{{ t('programs.host.noHost') }}</p>
          <TechnicalDetails>{{ t('programs.host.noHostTechnical') }}</TechnicalDetails>
        </template>
      </UAlert>
      <UAlert
        v-else-if="hostNote?.kind === 'unreachable'"
        icon="i-lucide-server-crash"
        color="error"
        variant="subtle"
        :description="t('programs.host.unreachable', { error: hostNote.error })"
        data-testid="programs-host-unreachable"
      />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable
        v-else
        :data="programs"
        :columns="columns"
        data-testid="programs-list"
      >
        <template #empty>
          <ListEmpty icon="i-lucide-boxes" :title="t('programs.empty')" />
        </template>
      </UTable>

      <UModal v-model:open="formOpen" :title="t('programs.addTitle')">
        <template #body>
          <form class="flex flex-col gap-4" @submit.prevent="register">
            <UFormField
              :label="t('programs.declaration')"
              name="declaration"
              required
              :help="t('programs.declarationHelp')"
            >
              <UTextarea
                v-model="pasted"
                :rows="12"
                autoresize
                class="w-full font-mono"
                data-testid="programs-declaration"
              />
            </UFormField>
            <UAlert
              v-if="problems.length"
              color="error"
              variant="subtle"
              :title="t('programs.registerFailed')"
              data-testid="programs-problems"
            >
              <template #description>
                <ul class="list-disc ps-4">
                  <li v-for="problem in problems" :key="problem">
                    {{ problem }}
                  </li>
                </ul>
              </template>
            </UAlert>
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                :label="t('common.actions.cancel')"
                @click="formOpen = false"
              />
              <UButton
                type="submit"
                :label="t('programs.register')"
                :loading="registering"
                :disabled="!pasted.trim()"
                data-testid="programs-register"
              />
            </div>
          </form>
        </template>
      </UModal>

      <ProgramApprovalModal
        v-if="reviewing"
        :program="reviewing"
        @close="reviewing = null"
        @done="approved"
      />

      <ProgramLogsModal
        v-if="watching"
        :name="watching"
        @close="watching = null"
      />
    </template>
  </UDashboardPanel>
</template>
