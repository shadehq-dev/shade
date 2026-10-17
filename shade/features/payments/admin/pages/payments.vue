<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Payment, PaymentSettingsView } from '../../shared/payments'
import type { Paginated } from '../../../../platform/common'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.update' })

/**
 * The payments service (decisions 0006, 0012): the Mollie API key plugins take payments with, whether payments
 * run in test mode, and the payments taken (filtered by status and plugin). The key is never shown: the field says
 * whether one is stored; typing replaces it, *Remove key* removes it. Replacing or removing the key while payments
 * still need it (open ones, paid ones not fully refunded: `needKey`) warns first (decision 3).
 */
const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('payments.title') })

const { data: view, refresh } = await useFetch<PaymentSettingsView>('/api/payments/settings')
const page = ref(1)
const status = ref<'all' | Payment['status']>('all')
const source = ref('')
watch([status, source], () => {
  page.value = 1
})
// Payments hold personal data: admins only (`private.read`); a custom role with `settings.read` sees the settings.
const mayReadList = can('private.read')
const { data: list, error: listError, refresh: refreshList } = await useFetch<Paginated<Payment>>('/api/payments', {
  immediate: mayReadList,
  watch: mayReadList ? undefined : false,
  query: computed(() => ({ page: page.value, perPage: 20, ...(status.value === 'all' ? {} : { status: status.value }), ...(source.value.trim() ? { source: source.value.trim() } : {}) })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})
const statusItems = computed(() => [{ label: t('payments.filters.allStatuses'), value: 'all' }, ...(['open', 'pending', 'paid', 'failed', 'canceled', 'expired'] as const).map(value => ({ label: t(`payments.status.${value}`), value }))])

const apiKey = ref('')
// A key typed in and not saved: ask before leaving (frontend plan step 5).
useUnsavedGuard(computed(() => !!apiKey.value))
const saving = ref(false)
const readonly = computed(() => !can('settings.update'))

/** Payments that still need the stored key: replacing or removing it asks first (decision 3). */
const needKey = computed(() => (view.value?.secrets.mollieApiKey ? view.value.needKey : 0))
const keyRisky = () => !needKey.value || confirm({
  title: t('payments.needKey.title'),
  description: t('payments.needKey.description', { count: needKey.value }, needKey.value),
  confirmLabel: t('payments.needKey.confirm'),
  danger: true
})

async function send(mollieApiKey: string | null | undefined) {
  saving.value = true
  try {
    await $fetch('/api/payments/settings', { method: 'PUT', body: { provider: 'mollie', ...(mollieApiKey !== undefined ? { mollieApiKey } : {}) } })
    apiKey.value = ''
    await Promise.all([refresh(), refreshList()])
    toast.add({ title: mollieApiKey === null ? t('payments.keyRemoved') : t('payments.saved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('payments.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function save() {
  if (apiKey.value && !(await keyRisky())) return
  await send(apiKey.value || undefined)
}

async function removeKey() {
  if (!(await confirm({ title: t('payments.remove.title'), description: t('payments.remove.description'), confirmLabel: t('payments.remove.confirm'), danger: true }))) return
  if (!(await keyRisky())) return
  await send(null)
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
              <div class="flex gap-2">
                <UInput
                  v-model="apiKey"
                  type="password"
                  autocomplete="off"
                  :placeholder="view?.secrets.mollieApiKey ? '••••••••' : 'test_…'"
                  class="w-full font-mono"
                />
                <UButton
                  v-if="view?.secrets.mollieApiKey"
                  :label="t('payments.remove.button')"
                  color="neutral"
                  variant="outline"
                  :disabled="saving"
                  @click="removeKey"
                />
              </div>
            </UFormField>
            <UAlert
              v-if="apiKey && needKey"
              class="mt-3"
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              :title="t('payments.needKey.title')"
              :description="t('payments.needKey.description', { count: needKey }, needKey)"
              data-testid="payments-need-key"
            />
          </fieldset>
        </UPageCard>

        <section class="flex flex-col gap-2">
          <h2 class="font-semibold text-highlighted">
            {{ t('payments.list.title') }}
          </h2>
          <div class="flex flex-wrap gap-2">
            <USelect
              v-model="status"
              :items="statusItems"
              :aria-label="t('payments.list.status')"
              class="w-full sm:w-48"
            />
            <UInput
              v-model="source"
              :placeholder="t('payments.filters.plugin')"
              :aria-label="t('payments.list.source')"
              class="w-full sm:w-48"
            />
          </div>
          <ListEmpty v-if="!mayReadList" icon="i-lucide-lock" :description="t('common.list.noAccess')" />
          <ListError v-else-if="listError" :error="listError" @retry="refreshList()" />
          <template v-else>
            <UTable :data="list.items" :columns="columns">
              <template #empty>
                <ListEmpty icon="i-lucide-credit-card" :title="t('payments.list.empty')" />
              </template>
            </UTable>
            <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
          </template>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
