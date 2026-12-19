<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { ApiToken, TokenRequest, TokenRequestStatusClass } from '../../shared/auth.ts'

/**
 * A token's recent calls (decision 0010 point 14), in the API tokens screen's slideover: when, the method, the route's
 * pattern, the status and how long it took, newest first, a page at a time, filtered by status class. Admins only
 * (`tokens.read`). The client is kept only as a hash and never shown.
 */
const props = defineProps<{ token: ApiToken }>()
const { t } = useI18n()

const status = ref<'all' | TokenRequestStatusClass>('all')
const { list, page, error, refresh, status: loading } = useApiList<TokenRequest>(() => `/api/tokens/${props.token.id}/requests`, {
  query: () => ({ status: status.value === 'all' ? undefined : status.value }),
  perPage: 50
})
const statusItems = computed(() => (['all', '2xx', '4xx', '5xx'] as const).map(value => ({ label: t(`team.tokens.calls.statuses.${value}`), value })))

const UBadge = resolveComponent('UBadge')
const colorOf = (code: number) => (code >= 500 ? 'error' : code >= 400 ? 'warning' : 'success')
const columns = computed<TableColumn<TokenRequest>[]>(() => [
  { accessorKey: 'at', header: t('team.tokens.calls.columns.when'), cell: ({ row }) => formatDate(row.original.at) },
  { accessorKey: 'method', header: t('team.tokens.calls.columns.method') },
  { accessorKey: 'route', header: t('team.tokens.calls.columns.route'), cell: ({ row }) => h('code', { class: 'text-xs break-all' }, row.original.route), meta: { class: { td: 'whitespace-normal' } } },
  { accessorKey: 'status', header: t('team.tokens.calls.columns.status'), cell: ({ row }) => h(UBadge, { color: colorOf(row.original.status), variant: 'subtle' }, () => String(row.original.status)) },
  { accessorKey: 'durationMs', header: t('team.tokens.calls.columns.duration'), cell: ({ row }) => t('team.tokens.calls.milliseconds', { ms: row.original.durationMs }) }
])
</script>

<template>
  <div class="flex flex-col gap-4" data-testid="token-recent-calls">
    <p class="text-sm text-muted">
      {{ t('team.tokens.calls.info') }}
    </p>
    <UFormField :label="t('team.tokens.calls.columns.status')" class="w-48">
      <USelect
        v-model="status"
        :items="statusItems"
        value-key="value"
        class="w-full"
      />
    </UFormField>
    <ListError v-if="error" :error="error" @retry="refresh()" />
    <UTable
      v-else
      :data="list.items"
      :columns="columns"
      :loading="loading === 'pending'"
      :caption="t('team.tokens.calls.title', { name: token.name })"
    >
      <template #empty>
        <ListEmpty icon="i-lucide-activity" :title="t('team.tokens.calls.empty')" />
      </template>
    </UTable>
    <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
  </div>
</template>
