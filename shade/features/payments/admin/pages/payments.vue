<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Payment, PaymentSettingsView } from '../../shared/payments'
import type { Paginated } from '../../../../platform/common'

/**
 * The payments service (decisions 0006, 0012): the Mollie API key plugins take payments with, whether payments
 * run in test mode, and the payments taken. The key is never shown: the field says whether one is stored;
 * typing replaces it.
 */
const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('payments.title') })

const { data: view, refresh } = await useFetch<PaymentSettingsView>('/api/payments/settings')
const page = ref(1)
const { data: list } = await useFetch<Paginated<Payment>>('/api/payments', {
  query: { page, perPage: 20 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const apiKey = ref('')
const saving = ref(false)
const readonly = computed(() => !can('settings.update'))

async function save() {
  saving.value = true
  try {
    await $fetch('/api/payments/settings', { method: 'PUT', body: { provider: 'mollie', ...(apiKey.value ? { mollieApiKey: apiKey.value } : {}) } })
    apiKey.value = ''
    await refresh()
    toast.add({ title: t('payments.saved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('payments.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

const euros = (cents: number) => new Intl.NumberFormat(locale.value, { style: 'currency', currency: 'EUR' }).format(cents / 100)
const statusColor = (status: Payment['status']) => status === 'paid' ? 'success' : status === 'open' || status === 'pending' ? 'info' : 'neutral'

const UBadge = resolveComponent('UBadge')
const columns = computed<TableColumn<Payment>[]>(() => [
  { accessorKey: 'createdAt', header: t('payments.list.when'), cell: ({ row }) => timeAgo(row.original.createdAt) },
  { accessorKey: 'description', header: t('payments.list.description') },
  { accessorKey: 'amountCents', header: t('payments.list.amount'), cell: ({ row }) => euros(row.original.amountCents) + (row.original.refundedCents ? ` (${t('payments.list.refunded', { amount: euros(row.original.refundedCents) })})` : '') },
  { accessorKey: 'source', header: t('payments.list.source') },
  {
    accessorKey: 'status',
    header: t('payments.list.status'),
    cell: ({ row }) => h('span', { class: 'flex gap-1' }, [
      h(UBadge, { variant: 'subtle', color: statusColor(row.original.status) }, () => t(`payments.status.${row.original.status}`)),
      row.original.mode === 'test' ? h(UBadge, { variant: 'outline', color: 'warning' }, () => t('payments.test')) : null
    ])
  }
])
</script>

<template>
  <UDashboardPanel id="payments">
    <template #header>
      <UDashboardNavbar :title="t('payments.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UBadge
            v-if="view?.configured"
            :color="view.mode === 'live' ? 'success' : 'warning'"
            variant="subtle"
            :label="view.mode === 'live' ? t('payments.live') : t('payments.testMode')"
            data-testid="payments-mode"
          />
          <UBadge
            v-else
            color="warning"
            variant="subtle"
            :label="t('payments.notSetUp')"
            data-testid="payments-mode"
          />
          <UButton
            v-if="!readonly"
            :label="t('common.actions.save')"
            :loading="saving"
            @click="save"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <p class="text-sm text-muted">
          {{ t('payments.intro') }}
        </p>
        <UPageCard :title="t('payments.mollie')" :description="t('payments.mollieHelp')" variant="subtle">
          <fieldset :disabled="readonly">
            <UFormField :label="t('payments.apiKey')" :help="view?.secrets.mollieApiKey ? t('payments.keySaved') : t('payments.keyHelp')">
              <UInput
                v-model="apiKey"
                type="password"
                autocomplete="off"
                :placeholder="view?.secrets.mollieApiKey ? '••••••••' : 'test_…'"
                class="w-full font-mono"
              />
            </UFormField>
          </fieldset>
        </UPageCard>

        <section class="flex flex-col gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ t('payments.list.title') }}
          </h2>
          <UTable :data="list.items" :columns="columns" :empty="t('payments.list.empty')" />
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
