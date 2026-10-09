<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Paginated } from '../../../../platform/common'
import type { Visitor, VisitorAccountSettingsView } from '../../shared/visitors'

/**
 * Visitor accounts (decisions 0012, 0016): switching them on (needs email), and the people who signed up, with
 * deleting an account when someone asks (GDPR). Visitors sign up and in on the site's /account page.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('visitors.title') })

const { data: settings, refresh: refreshSettings } = await useFetch<VisitorAccountSettingsView>('/api/visitors/settings')
const search = ref('')
const page = ref(1)
watch(search, () => {
  page.value = 1
})
const { data: list, refresh } = await useFetch<Paginated<Visitor>>('/api/visitors', {
  query: { search, page, perPage: 25 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 25 })
})

async function setEnabled(enabled: boolean) {
  try {
    await $fetch('/api/visitors/settings', { method: 'PUT', body: { enabled } })
    await refreshSettings()
    toast.add({ title: enabled ? t('visitors.switchedOn') : t('visitors.switchedOff'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('visitors.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove(visitor: Visitor) {
  const ok = await confirm({
    title: t('visitors.delete.title', { name: visitor.name }),
    description: t('visitors.delete.description'),
    confirmLabel: t('visitors.delete.confirm'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/visitors/${visitor.id}`, { method: 'DELETE' })
    toast.add({ title: t('visitors.delete.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('visitors.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const columns = computed<TableColumn<Visitor>[]>(() => [
  { accessorKey: 'name', header: t('visitors.columns.name') },
  { accessorKey: 'email', header: t('visitors.columns.email') },
  {
    accessorKey: 'emailVerified',
    header: t('visitors.columns.status'),
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: row.original.emailVerified ? 'success' : 'neutral' }, () => row.original.emailVerified ? t('visitors.confirmed') : t('visitors.unconfirmed'))
  },
  { accessorKey: 'createdAt', header: t('visitors.columns.since'), cell: ({ row }) => timeAgo(row.original.createdAt) },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => can('settings.update')
      ? h(UButton, { 'icon': 'i-lucide-trash-2', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('visitors.delete.label', { name: row.original.name }), 'onClick': () => remove(row.original) })
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="visitors">
    <template #header>
      <UDashboardNavbar :title="t('visitors.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <UPageCard :title="t('visitors.accounts')" :description="t('visitors.intro')" variant="subtle">
          <USwitch
            :model-value="settings?.enabled ?? false"
            :label="t('visitors.on')"
            :disabled="!can('settings.update') || (!settings?.enabled && !settings?.emailReady)"
            @update:model-value="setEnabled($event)"
          />
          <p v-if="!settings?.emailReady" class="text-sm text-muted">
            {{ t('visitors.needsEmail') }}
            <ULink to="/email" class="text-primary">
              {{ t('visitors.setUpEmail') }}
            </ULink>
          </p>
        </UPageCard>

        <section class="flex flex-col gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('visitors.search')"
            class="max-w-sm"
          />
          <UTable :data="list.items" :columns="columns" :empty="t('visitors.empty')" />
          <UPagination
            v-if="list.total > list.perPage"
            v-model:page="page"
            :items-per-page="list.perPage"
            :total="list.total"
          />
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
