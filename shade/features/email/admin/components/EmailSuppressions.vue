<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { EmailSuppression } from '../../shared/email'
import type { Paginated } from '../../../../kernel/common'

/**
 * Blocked addresses (decision 0010 point 29.5): addresses SHADE no longer sends to after a hard bounce, a complaint, three
 * soft bounces in a week or an admin's block. Mail with a link still goes. An admin unblocks one, or blocks one by hand
 * (a late bounce in an SMTP mailbox). Both are audited without the address. Admins (`settings.update`).
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const page = ref(1)
const { data, error, refresh } = await useFetch<Paginated<EmailSuppression>>('/api/email/suppressions', {
  query: computed(() => ({ page: page.value, perPage: 20 })),
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const address = ref('')
const blocking = ref(false)
async function block() {
  blocking.value = true
  try {
    await $fetch('/api/email/suppressions', { method: 'POST', body: { address: address.value.trim() } })
    toast.add({ title: t('email.suppressions.blocked'), color: 'success' })
    address.value = ''
    await refresh()
  } catch (failure) {
    toast.add({ title: t('email.suppressions.blockFailed'), description: apiErrorMessage(failure), color: 'error' })
  } finally {
    blocking.value = false
  }
}

async function unblock(entry: EmailSuppression) {
  const sure = await confirm({
    title: t('email.suppressions.unblockTitle', { address: entry.address }),
    description: t(entry.reason === 'complaint' ? 'email.suppressions.unblockComplaint' : 'email.suppressions.unblockDescription'),
    confirmLabel: t('email.suppressions.unblock')
  })
  if (!sure) return
  try {
    await $fetch(`/api/email/suppressions/${entry.id}`, { method: 'DELETE' })
    toast.add({ title: t('email.suppressions.unblocked'), color: 'success' })
    await refresh()
  } catch (failure) {
    toast.add({ title: t('email.suppressions.unblockFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

const UButton = resolveComponent('UButton')
const reasonOf = (row: EmailSuppression) => t(`email.suppressions.reasons.${row.reason}`)
const untilOf = (row: EmailSuppression) => row.until ? formatDate(row.until) : t('email.suppressions.untilLifted')
const columns = computed<TableColumn<EmailSuppression>[]>(() => [
  // The card is narrow at every width: the reason and the dates go under the address, not in columns of their own.
  {
    accessorKey: 'address',
    header: t('email.suppressions.address'),
    cell: ({ row }) => [row.original.address, h('span', { class: 'block text-xs text-muted' }, `${reasonOf(row.original)} · ${formatDate(row.original.since)} – ${untilOf(row.original)}`)],
    meta: { class: { td: 'whitespace-normal [overflow-wrap:anywhere]' } }
  },
  {
    id: 'actions',
    header: () => h('span', { class: 'sr-only' }, t('email.suppressions.actions')),
    cell: ({ row }) => h(UButton, {
      'label': t('email.suppressions.unblock'),
      'aria-label': t('email.suppressions.unblockAddress', { address: row.original.address }),
      'color': 'neutral',
      'variant': 'outline',
      'size': 'xs',
      'onClick': () => unblock(row.original)
    })
  }
])
</script>

<template>
  <UPageCard
    :title="t('email.suppressions.title')"
    :description="t('email.suppressions.description')"
    variant="subtle"
    :ui="{ container: 'min-w-0', wrapper: 'min-w-0' }"
    data-testid="email-suppressions"
  >
    <!-- The table scrolls inside the card: without min-w-0 the card's grid grows to the table's width. -->
    <div class="flex min-w-0 flex-col gap-4">
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="block">
        <UFormField :label="t('email.suppressions.blockLabel')" class="min-w-64 flex-1">
          <UInput
            v-model="address"
            type="email"
            autocomplete="off"
            class="w-full"
            data-testid="email-suppressions-address"
          />
        </UFormField>
        <UButton
          type="submit"
          :label="t('email.suppressions.block')"
          color="neutral"
          variant="outline"
          :loading="blocking"
          :disabled="!address.trim()"
          data-testid="email-suppressions-block"
        />
      </form>
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <template v-else>
        <UTable
          :data="data.items"
          :columns="columns"
          tabindex="0"
          :aria-label="t('email.suppressions.title')"
        >
          <template #empty>
            <ListEmpty icon="i-lucide-mail-check" :title="t('email.suppressions.empty')" />
          </template>
        </UTable>
        <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />
      </template>
    </div>
  </UPageCard>
</template>
