<script setup lang="ts">
import type { Paginated } from '@shadecms/shade/schema'
import type { Order, OrderStatus } from '../schema'

/**
 * Orders list with a detail slide-over. Mounted at /modules/commerce/orders by the CMS Nuxt module.
 * TODO(10-commerce):
 * - Fetch GET /api/modules/commerce/orders (status filter, search, pagination).
 * - Detail: lines, totals, address, payment id with a link to the provider dashboard, status history (audit).
 * - Actions per can(): mark fulfilled, cancel (pending only), refund (amount, reason) → confirm modal.
 * - Stock: a tab or page to set on-hand per SKU (PUT /api/modules/commerce/stock/:sku).
 */
const UBadge = resolveComponent('UBadge')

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

const money = (cents: number) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(cents / 100)

// Module packages do not depend on @nuxt/ui, so columns are typed locally (same shape as UTable's TableColumn).
interface Cell { row: { original: Order } }
const columns = [
  { accessorKey: 'number', header: 'Order' },
  { accessorKey: 'name', header: 'Customer' },
  { accessorKey: 'status', header: 'Status', cell: ({ row }: Cell) => h(UBadge, { variant: 'subtle', color: statusColor[row.original.status], class: 'capitalize' }, () => row.original.status) },
  { accessorKey: 'totalCents', header: 'Total', cell: ({ row }: Cell) => money(row.original.totalCents) },
  { accessorKey: 'createdAt', header: 'Placed' }
]
</script>

<template>
  <UDashboardPanel id="commerce-orders">
    <template #header>
      <UDashboardNavbar title="Orders">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <USelect
            v-model="status"
            :items="['all', 'pending', 'paid', 'fulfilled', 'failed', 'expired', 'cancelled', 'refunded']"
            class="-ms-1 min-w-36"
          />
        </template>
      </UDashboardToolbar>
    </template>
    <template #body>
      <UTable :data="data.items" :columns="columns" @select="(_e: Event, row: { original: Order }) => selected = row.original" />
      <USlideover :open="!!selected" :title="selected ? `Order ${selected.number}` : ''" @update:open="(open: boolean) => !open && (selected = null)">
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
