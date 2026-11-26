<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { BulkListView, BulkListsView } from '../../../../shared/mailing-lists'

// The route refuses what the sidebar hides (the API refuses it anyway): the lists show addresses, as the email log does.
definePageMeta({ can: 'private.read' })

/**
 * Plugins' mailing lists (decision 0013 point 24.8): how many people are subscribed, waiting for their confirmation,
 * unsubscribed and suppressed on each list, and each plugin's bulk mail of the last 24 hours against its cap. Read only:
 * people join and leave through the plugin's own pages; an address is blocked on the Settings tab. Opening a list shows
 * who is on it.
 */
const { t, locale } = useI18n()
useSeoMeta({ title: () => t('mailingLists.title') })

const { data, error, refresh } = await useFetch<BulkListsView>('/api/email/lists', { default: () => ({ lists: [], plugins: [], objections: 0 }) })

const total = (key: 'subscribed' | 'pending' | 'unsubscribed' | 'suppressed') => data.value.lists.reduce((sum, list) => sum + list[key], 0)
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)

const NuxtLink = resolveComponent('NuxtLink')
const columns = computed<TableColumn<BulkListView>[]>(() => [
  {
    id: 'list',
    header: t('mailingLists.list'),
    cell: ({ row }) => [
      h(NuxtLink, { to: `/email/lists/${row.original.plugin}/${row.original.list}`, class: 'font-medium text-highlighted hover:underline' }, () => row.original.list),
      h('span', { class: 'block text-xs text-muted' }, t('mailingLists.ofPlugin', { plugin: row.original.plugin })),
      phoneLine(t('mailingLists.phoneCounts', { subscribed: number(row.original.subscribed), pending: number(row.original.pending), unsubscribed: number(row.original.unsubscribed), suppressed: number(row.original.suppressed) }))
    ]
  },
  ...(['subscribed', 'pending', 'unsubscribed', 'suppressed'] as const).map(key => ({
    accessorKey: key,
    header: t(`mailingLists.counts.${key}`),
    cell: ({ row }: { row: { original: BulkListView } }) => number(row.original[key]),
    meta: { class: { th: 'hidden text-right sm:table-cell', td: 'hidden text-right font-mono tabular-nums sm:table-cell' } }
  }))
])
</script>

<template>
  <UDashboardPanel id="email-lists">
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
        <PageHeader
          :title="t('mailingLists.title')"
          :lead="t('mailingLists.lead')"
          :note="t('mailingLists.note')"
          note-icon="i-lucide-shield-check"
        />
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <template v-else>
          <StatRow data-testid="email-lists-totals">
            <StatCard :label="t('mailingLists.counts.subscribed')" :value="total('subscribed')" />
            <StatCard :label="t('mailingLists.counts.pending')" :value="total('pending')" :help="t('mailingLists.help.pending')" />
            <StatCard :label="t('mailingLists.counts.unsubscribed')" :value="total('unsubscribed')" />
            <StatCard :label="t('mailingLists.counts.suppressed')" :value="total('suppressed')" :help="t('mailingLists.help.suppressed')" />
          </StatRow>

          <section class="flex flex-col gap-3" data-testid="email-lists-table">
            <SectionLabel as="h2">
              {{ t('mailingLists.lists') }}
            </SectionLabel>
            <UTable
              :data="data.lists"
              :columns="columns"
              tabindex="0"
              :aria-label="t('mailingLists.lists')"
            >
              <template #empty>
                <ListEmpty icon="i-lucide-mail" :title="t('mailingLists.empty')" :description="t('mailingLists.emptyDescription')" />
              </template>
            </UTable>
          </section>

          <section v-if="data.plugins.length" class="flex flex-col gap-3" data-testid="email-lists-sends">
            <SectionLabel as="h2">
              {{ t('mailingLists.sends') }}
            </SectionLabel>
            <StatRow :columns="3">
              <StatCard
                v-for="entry in data.plugins"
                :key="entry.plugin"
                :label="t('mailingLists.ofPlugin', { plugin: entry.plugin })"
                :value="entry.sent"
                :help="t('mailingLists.cap', { cap: number(entry.cap) })"
              />
            </StatRow>
          </section>

          <p class="flex items-start gap-1.5 text-sm text-muted" data-testid="email-lists-objections">
            <UIcon name="i-lucide-user-x" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{{ t('mailingLists.objections', { shown: number(data.objections) }, data.objections) }}</span>
          </p>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
