<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { HostedService, ServiceHostState, ServiceView } from '../../shared/services'

/**
 * The client's services (decision 0002 point 14; shade-services plan step H2): an admin pastes a service's declaration
 * (`service.json`), reviews what it asks for, approves it after signing in again, and, without a host, copies its token,
 * shown once. Revoking takes the token away at once and takes the service off the host. With a host (shade-services
 * plan steps H5 and H6), each service's state there, Start (which gives it a new token through the host) and Stop, and
 * its log and use (**Logs**, `services.read`). Admins only (`services.read`, `services.manage`).
 */

definePageMeta({ can: 'services.read' })
const { t } = useI18n()
useSeoMeta({ title: () => t('services.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const { data: services, error, refresh: refreshServices } = await useFetch<ServiceView[]>('/api/services', { default: () => [] })
const { data: host, refresh: refreshHost } = await useAsyncData('services-host', () => $fetch<ServiceHostState>('/api/services/host'), { default: (): ServiceHostState => ({ configured: false }) })
/** What the screen says about the host: nothing while it answers. */
const hostNote = computed(() => !host.value.configured ? { kind: 'none' as const } : !host.value.reachable ? { kind: 'unreachable' as const, error: host.value.error } : null)

/** The list and the host's state again, after a change. */
async function refresh() {
  await Promise.all([refreshServices(), refreshHost()])
}

/** A service as the host has it: undefined when there is no host or it is not reachable, null when it is not there. */
function onHost(name: string): HostedService | null | undefined {
  const state = host.value
  if (!state.configured || !state.reachable) return undefined
  return state.services[name] ?? null
}

// While a service is getting or scanning its image, the host's state is read again every few seconds.
const busyOnHost = computed(() => {
  const state = host.value
  return state.configured && state.reachable && Object.values(state.services).some(service => ['pulling', 'scanning', 'restarting'].includes(service.status))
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
    problems.value = [t('services.notJson')]
    return
  }
  try {
    const service = await $fetch<ServiceView>('/api/services', { method: 'POST', body: { declaration } })
    toast.add({ title: t('services.registered', { name: service.name }), color: 'success' })
    formOpen.value = false
    await refresh()
  } catch (failure) {
    const issues = apiErrorOf(failure)?.issues ?? []
    if (!issues.length) throw failure
    problems.value = issues.map(issue => `${issue.path ? `${issue.path}: ` : ''}${keyedServerMessage(issue.message, issue)}`)
  }
}, { failed: 'services.registerFailed' })

// ─── approving and revoking ─────────────────────────────────────────────────────────────────────────────────

/** The service whose approval dialog is open. */
const reviewing = ref<ServiceView | null>(null)

async function approved() {
  reviewing.value = null
  await refresh()
}

async function revoke(service: ServiceView) {
  const ok = await confirm({
    title: t('services.revokeTitle', { name: service.name }),
    description: t('services.revokeDescription'),
    confirmLabel: t('services.revoke'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/services/${encodeURIComponent(service.name)}/revoke`, { method: 'POST' })
    toast.add({ title: t('services.revoked', { name: service.name }), color: 'success' })
    await refresh()
  } catch (failure) {
    toast.add({ title: t('services.revokeFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

/** The service whose log and use are open. */
const watching = ref<string | null>(null)

// ─── starting and stopping on the host ───────────────────────────────────────────────────────────────────────

async function startOrStop(service: ServiceView, action: 'start' | 'stop') {
  try {
    await $fetch(`/api/services/${encodeURIComponent(service.name)}/${action}`, { method: 'POST' })
    toast.add({ title: t(action === 'start' ? 'services.host.started' : 'services.host.stopped', { name: service.name }), color: 'success' })
  } catch (failure) {
    toast.add({ title: t(action === 'start' ? 'services.host.startFailed' : 'services.host.stopFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
  await refresh()
}

const statusColor = { pending: 'warning', approved: 'success', revoked: 'neutral' } as const
const hostColor = { pulling: 'info', scanning: 'info', running: 'success', restarting: 'warning', failed: 'error', stopped: 'neutral' } as const

const columns = computed<TableColumn<ServiceView>[]>(() => [
  {
    accessorKey: 'name',
    header: t('services.columns.service'),
    cell: ({ row }) => h('div', { class: 'flex flex-col gap-0.5 min-w-0' }, [
      h('span', { class: 'font-medium' }, row.original.name),
      h('span', { class: 'text-xs text-muted' }, row.original.description)
    ])
  },
  {
    accessorKey: 'imageDigest',
    header: t('services.columns.image'),
    cell: ({ row }) => h('code', { class: 'text-xs break-all', title: row.original.declaration.image }, `${row.original.imageDigest.slice(0, 19)}…`)
  },
  {
    id: 'uses',
    header: t('services.columns.uses'),
    cell: ({ row }) => {
      const uses = row.original.declaration.capabilities.uses ?? []
      return uses.length ? h('span', { class: 'text-sm' }, uses.join(', ')) : h('span', { class: 'text-sm text-muted' }, t('services.noUses'))
    }
  },
  {
    accessorKey: 'status',
    header: t('services.columns.status'),
    cell: ({ row }) => {
      const service = row.original
      return h('div', { class: 'flex flex-col items-start gap-1' }, [
        h(UBadge, { color: statusColor[service.status], variant: 'subtle' }, () => t(`services.status.${service.status}`)),
        service.status === 'approved' && service.approvedAt
          ? h('span', { class: 'text-xs text-muted' }, service.approvedBy
              ? t('services.approvedBy', { name: service.approvedBy, date: formatDate(service.approvedAt) })
              : t('services.approvedOn', { date: formatDate(service.approvedAt) }))
          : null,
        service.tokenStopped
          ? h('span', { 'class': 'text-xs text-warning', 'data-testid': 'service-token-stopped' }, t('services.tokenStopped'))
          : null
      ])
    }
  },
  {
    id: 'host',
    header: t('services.host.column'),
    cell: ({ row }) => {
      const service = row.original
      const hosted = onHost(service.name)
      if (hosted === undefined || (service.status !== 'approved' && !hosted)) return null
      if (!hosted) return h('span', { 'class': 'text-sm text-muted', 'data-testid': `service-host-${service.name}` }, t('services.host.notOnHost'))
      return h('div', { 'class': 'flex flex-col items-start gap-1', 'data-testid': `service-host-${service.name}` }, [
        h(UBadge, { color: hostColor[hosted.status], variant: 'subtle' }, () => t(`services.host.status.${hosted.status}`)),
        h('span', { class: 'text-xs text-muted' }, t(`services.host.isolation.${hosted.isolation}`)),
        hosted.restarts ? h('span', { class: 'text-xs text-muted' }, t('services.host.restarts', { count: hosted.restarts })) : null,
        hosted.error ? h('span', { class: 'text-xs text-error break-words' }, hosted.error) : null,
        service.status === 'revoked' ? h('span', { class: 'text-xs text-warning' }, t('services.host.stillOnHost')) : null
      ])
    }
  },
  {
    id: 'actions',
    cell: ({ row }) => {
      const service = row.original
      const hosted = onHost(service.name)
      // Its log and use, for whoever may see the services, while the host has it.
      const logsButton = hosted ? h(UButton, { 'label': t('services.logs.open'), 'icon': 'i-lucide-scroll-text', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('services.logs.open')}: ${service.name}`, 'data-testid': `service-logs-${service.name}`, 'onClick': () => (watching.value = service.name) }) : null
      if (!can('services.manage')) return logsButton ? h('div', { class: 'text-right' }, logsButton) : null
      if (service.status === 'pending') {
        return h('div', { class: 'text-right' }, h(UButton, { 'label': t('services.review'), 'size': 'sm', 'aria-label': `${t('services.review')}: ${service.name}`, 'data-testid': `service-review-${service.name}`, 'onClick': () => (reviewing.value = service) }))
      }
      const revokeButton = h(UButton, { 'label': t('services.revoke'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('services.revoke')}: ${service.name}`, 'data-testid': `service-revoke-${service.name}`, 'onClick': () => revoke(service) })
      if (service.status === 'approved') {
        const running = hosted && ['pulling', 'scanning', 'running', 'restarting'].includes(hosted.status)
        const hostButton = hosted === undefined
          ? null
          : running
            ? h(UButton, { 'label': t('services.host.stop'), 'color': 'neutral', 'variant': 'outline', 'size': 'sm', 'aria-label': `${t('services.host.stop')}: ${service.name}`, 'data-testid': `service-stop-${service.name}`, 'onClick': () => startOrStop(service, 'stop') })
            : h(UButton, { 'label': t('services.host.start'), 'size': 'sm', 'aria-label': `${t('services.host.start')}: ${service.name}`, 'data-testid': `service-start-${service.name}`, 'onClick': () => startOrStop(service, 'start') })
        return h('div', { class: 'flex justify-end gap-2' }, [logsButton, hostButton, revokeButton])
      }
      // Revoked, but the host could not take it off then: revoking again does.
      if (service.status === 'revoked' && hosted) return h('div', { class: 'flex justify-end gap-2' }, [logsButton, revokeButton])
      return null
    }
  }
])
</script>

<template>
  <UDashboardPanel id="services">
    <template #header>
      <UDashboardNavbar :title="t('services.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('services.manage')"
            :label="t('services.add')"
            icon="i-lucide-plus"
            data-testid="services-add"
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
          <p>{{ t('services.info') }}</p>
          <TechnicalDetails>{{ t('services.infoTechnical') }}</TechnicalDetails>
        </template>
      </UAlert>
      <UAlert
        v-if="hostNote?.kind === 'none'"
        icon="i-lucide-server-off"
        color="warning"
        variant="subtle"
        data-testid="services-no-host"
      >
        <template #description>
          <p>{{ t('services.host.noHost') }}</p>
          <TechnicalDetails>{{ t('services.host.noHostTechnical') }}</TechnicalDetails>
        </template>
      </UAlert>
      <UAlert
        v-else-if="hostNote?.kind === 'unreachable'"
        icon="i-lucide-server-crash"
        color="error"
        variant="subtle"
        :description="t('services.host.unreachable', { error: hostNote.error })"
        data-testid="services-host-unreachable"
      />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable
        v-else
        :data="services"
        :columns="columns"
        data-testid="services-list"
      >
        <template #empty>
          <ListEmpty icon="i-lucide-boxes" :title="t('services.empty')" />
        </template>
      </UTable>

      <UModal v-model:open="formOpen" :title="t('services.addTitle')">
        <template #body>
          <form class="flex flex-col gap-4" @submit.prevent="register">
            <UFormField
              :label="t('services.declaration')"
              name="declaration"
              required
              :help="t('services.declarationHelp')"
            >
              <UTextarea
                v-model="pasted"
                :rows="12"
                autoresize
                class="w-full font-mono"
                data-testid="services-declaration"
              />
            </UFormField>
            <UAlert
              v-if="problems.length"
              color="error"
              variant="subtle"
              :title="t('services.registerFailed')"
              data-testid="services-problems"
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
                :label="t('services.register')"
                :loading="registering"
                :disabled="!pasted.trim()"
                data-testid="services-register"
              />
            </div>
          </form>
        </template>
      </UModal>

      <ServiceApprovalModal
        v-if="reviewing"
        :service="reviewing"
        @close="reviewing = null"
        @done="approved"
      />

      <ServiceLogsModal
        v-if="watching"
        :name="watching"
        @close="watching = null"
      />
    </template>
  </UDashboardPanel>
</template>
