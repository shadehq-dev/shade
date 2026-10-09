<script setup lang="ts">
import type { Paginated } from '../../../platform/common'
import type { Order, OrderStatus } from '../shared/schema'

/**
 * Orders list with a detail slide-over. Mounted at /plugins/commerce/orders by the CMS Nuxt module.
 * TODO(10-commerce):
 * - Fetch GET /api/plugins/commerce/orders (status filter, search, pagination).
 * - Detail: lines, totals, address, payment id with a link to the provider dashboard, status history (audit).
 * - Actions per can(): mark fulfilled, cancel (pending only), refund (amount, reason) → confirm modal.
 * - Stock: a tab or page to set on-hand per SKU (PUT /api/plugins/commerce/stock/:sku).
 */
const UBadge = resolveComponent('UBadge')
const { t } = useI18n()

const status = ref<OrderStatus | 'all'>('all')
const data = ref<Paginated<Order>>({ items: [], total: 0, page: 1, perPage: 20 })
const selected = ref<Order | null>(null)

const statusColor: Record<OrderStatus, 'neutral' | 'success' | 'error' | 'warning' | 'info'> = {
  pending: 'warning',
  paid: 'success',
  failed: 'error',
  expired: 'neutral',
  fulfilled: 'info',
  cancelled: 'neutral',
  refunded: 'neutral'
}

const statusItems = computed(() => (['all', 'pending', 'paid', 'fulfilled', 'failed', 'expired', 'cancelled', 'refunded'] as const)
  .map(value => ({ label: t(`commerce.status.${value}`), value })))

const money = (cents: number) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(cents / 100)

// Module packages do not depend on @nuxt/ui, so columns are typed locally (same shape as UTable's TableColumn).
interface Cell { row: { original: Order } }
const columns = computed(() => [
  { accessorKey: 'number', header: t('commerce.orders.columns.number') },
  { accessorKey: 'name', header: t('commerce.orders.columns.customer') },
  { accessorKey: 'status', header: t('commerce.orders.columns.status'), cell: ({ row }: Cell) => h(UBadge, { variant: 'subtle', color: statusColor[row.original.status] }, () => t(`commerce.status.${row.original.status}`)) },
  { accessorKey: 'totalCents', header: t('commerce.orders.columns.total'), cell: ({ row }: Cell) => money(row.original.totalCents) },
  { accessorKey: 'createdAt', header: t('commerce.orders.columns.placed') }
])
</script>

<template>
  <UDashboardPanel id="commerce-orders">
    <template #header>
      <UDashboardNavbar :title="t('commerce.orders.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <USelect
            v-model="status"
            :items="statusItems"
            class="-ms-1 min-w-36"
          />
        </template>
      </UDashboardToolbar>
    </template>
    <template #body>
      <UTable :data="data.items" :columns="columns" @select="(_e: Event, row: { original: Order }) => selected = row.original" />
      <USlideover :open="!!selected" :title="selected ? t('commerce.orders.orderTitle', { number: selected.number }) : ''" @update:open="(open: boolean) => !open && (selected = null)">
        <template #body>
          <ul v-if="selected" class="flex flex-col gap-2 text-sm">
            <li v-for="line in selected.lines" :key="line.sku" class="flex justify-between">
              <span>{{ line.quantity }} × {{ line.title }}</span>
              <span>{{ money(line.totalCents) }}</span>
            </li>
          </ul>
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>
