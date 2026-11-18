<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { BulkSubscriberStatus, BulkSubscriberView } from '../../../../../shared/bulk'
import type { Paginated } from '../../../../../../../kernel/common'

// The route refuses what the sidebar hides (the API refuses it anyway): it shows addresses.
definePageMeta({ can: 'private.read' })

/**
 * One plugin's mailing list (decision 0010 point 31.8): who is on it, the latest sign-up first, 50 a page, optionally of
 * one status: subscribed, waiting for their confirmation, unsubscribed, or suppressed (a bounce, a complaint, or a block
 * that stands now). Read only.
 */
const { t } = useI18n()
const route = useRoute()
const plugin = computed(() => String(route.params.plugin))
const list = computed(() => String(route.params.list))
useSeoMeta({ title: () => list.value })

const page = ref(1)
const status = ref<'all' | BulkSubscriberStatus>('all')
watch(status, () => {
  page.value = 1
})
const { data, error, refresh } = await useFetch<Paginated<BulkSubscriberView>>(() => `/api/email/lists/${plugin.value}/${list.value}`, {
  query: computed(() => ({ perPage: 50, page: page.value, ...(status.value !== 'all' ? { status: status.value } : {}) })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 50 })
})

const statuses = computed(() => [
  { label: t('email.lists.allStatuses'), value: 'all' },
  ...(['subscribed', 'pending', 'unsubscribed', 'suppressed'] as const).map(value => ({ label: t(`email.lists.status.${value}`), value }))
])
const colour = { subscribed: 'success', pending: 'info', unsubscribed: 'neutral', suppressed: 'warning' } as const
const ended = (row: BulkSubscriberView) => row.endedAt
  ? t('email.lists.endedOn', { date: formatDate(row.endedAt), how: row.endedBy ? t(`email.lists.endedBy.${row.endedBy}`) : '' }).trim()
  : ''

const UBadge = resolveComponent('UBadge')
const columns = computed<TableColumn<BulkSubscriberView>[]>(() => [
  {
    accessorKey: 'address',
    header: t('email.lists.address'),
    cell: ({ row }) => [row.original.address, phoneLine([formatDate(row.original.requestedAt), ended(row.original)].filter(Boolean).join(' · '), '[overflow-wrap:anywhere]')],
    meta: { class: { td: 'whitespace-normal [overflow-wrap:anywhere]' } }
  },
  {
    accessorKey: 'status',
    header: t('email.lists.statusHeader'),
    cell: ({ row }) => h(UBadge, { color: colour[row.original.status], variant: 'subtle', label: t(`email.lists.status.${row.original.status}`) })
  },
  { accessorKey: 'requestedAt', header: t('email.lists.signedUp'), cell: ({ row }) => formatDate(row.original.requestedAt), meta: wideOnly },
  { accessorKey: 'confirmedAt', header: t('email.lists.confirmed'), cell: ({ row }) => row.original.confirmedAt ? formatDate(row.original.confirmedAt) : '–', meta: wideOnly },
  { id: 'ended', header: t('email.lists.ended'), cell: ({ row }) => ended(row.original) || '–', meta: wideOnly },
  { accessorKey: 'source', header: t('email.lists.source'), cell: ({ row }) => row.original.source ?? '–', meta: wideOnly }
])
</script>

<template>
  <UDashboardPanel id="email-list">
    <template #header>
      <UDashboardNavbar :title="t('email.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
      <EmailTabs />
    </template>

    <template #body>
      <AdminPage width="wide">
        <ULink to="/email/lists" class="self-start text-sm">
          ← {{ t('email.lists.back') }}
        </ULink>
        <PageHeader :title="list" :lead="t('email.lists.ofPlugin', { plugin })">
          <template #actions>
            <USelect
              v-model="status"
              :items="statuses"
              value-key="value"
              :aria-label="t('email.lists.statusHeader')"
              class="w-48"
              data-testid="email-list-status"
            />
          </template>
        </PageHeader>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <template v-else>
          <UTable
            :data="data.items"
            :columns="columns"
            tabindex="0"
            :aria-label="t('email.lists.subscribers', { list })"
            data-testid="email-list-subscribers"
          >
            <template #empty>
              <ListEmpty icon="i-lucide-users" :title="t('email.lists.noSubscribers')" />
            </template>
          </UTable>
          <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
