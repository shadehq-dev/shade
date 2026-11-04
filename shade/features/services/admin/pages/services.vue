<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { ServiceView } from '../../shared/services'

/**
 * The client's services (decision 0024; shade-host plan step H2): an admin pastes a service's declaration
 * (`service.json`), reviews what it asks for, approves it after signing in again, and copies its token, shown once.
 * Revoking takes the token away at once. Admins only (`services.read`, `services.manage`). Nothing runs a service yet.
 */

definePageMeta({ can: 'services.read' })
const { t } = useI18n()
useSeoMeta({ title: () => t('services.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const { data: services, error, refresh } = await useFetch<ServiceView[]>('/api/services', { default: () => [] })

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

const statusColor = { pending: 'warning', approved: 'success', revoked: 'neutral' } as const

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
    id: 'actions',
    cell: ({ row }) => {
      const service = row.original
      if (!can('services.manage')) return null
      if (service.status === 'pending') {
        return h('div', { class: 'text-right' }, h(UButton, { 'label': t('services.review'), 'size': 'sm', 'aria-label': `${t('services.review')}: ${service.name}`, 'data-testid': `service-review-${service.name}`, 'onClick': () => (reviewing.value = service) }))
      }
      if (service.status === 'approved') {
        return h('div', { class: 'text-right' }, h(UButton, { 'label': t('services.revoke'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('services.revoke')}: ${service.name}`, 'data-testid': `service-revoke-${service.name}`, 'onClick': () => revoke(service) }))
      }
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
        :description="t('services.info')"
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
    </template>
  </UDashboardPanel>
</template>
