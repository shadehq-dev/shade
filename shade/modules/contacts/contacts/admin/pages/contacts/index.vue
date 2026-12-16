<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { RecordRow } from '../../../../../content/entries/shared/index.ts'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'private.read' })

/**
 * The People screen (decision 0002 point 24): every person a module met by email address, with or without an account.
 * A contact opens with what each module keeps about them, in a panel per module. The list is the contacts record
 * entity's generated one (RS5i): keyset-paged, searched by part of the address.
 */
const { t } = useI18n()
useSeoMeta({ title: () => t('contacts.title') })

const search = ref('')
const { items, page, error, refresh, nextPage, prevPage, hasNext, hasPrev } = useEntityList('/api/contacts', { query: () => ({ search: search.value || undefined }) })

const UBadge = resolveComponent('UBadge')
const ULink = resolveComponent('ULink')
const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
const status = (row: RecordRow) => h(UBadge, { variant: 'subtle', color: row.data.confirmedAt ? 'success' : 'neutral' }, () => row.data.confirmedAt ? t('contacts.confirmed') : t('contacts.unconfirmed'))
const columns = computed<TableColumn<RecordRow>[]>(() => [
  {
    accessorKey: 'data.email',
    header: t('contacts.columns.email'),
    cell: ({ row }) => [
      h(ULink, { to: `/contacts/${row.original.id}`, class: 'font-medium text-highlighted [overflow-wrap:anywhere]' }, () => String(row.original.data.email)),
      phoneLine([status(row.original), ' · ', h(RelativeTime, { value: row.original.meta.createdAt })])
    ]
  },
  { accessorKey: 'data.confirmedAt', header: t('contacts.columns.status'), cell: ({ row }) => status(row.original), meta: wideOnly },
  { accessorKey: 'data.account', header: t('contacts.columns.account'), cell: ({ row }) => row.original.data.account ? t('contacts.hasAccount') : t('contacts.noAccount'), meta: wideOnly },
  { accessorKey: 'meta.createdAt', header: t('contacts.columns.since'), cell: ({ row }) => h(RelativeTime, { value: row.original.meta.createdAt }), meta: wideOnly }
])
</script>

<template>
  <UDashboardPanel id="contacts">
    <template #header>
      <AdminTopBar :title="t('contacts.title')" />
    </template>

    <template #body>
      <AdminPage>
        <p class="text-sm text-muted">
          {{ t('contacts.intro') }}
        </p>
        <section class="flex flex-col gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('contacts.search')"
            :aria-label="t('contacts.search')"
            class="max-w-sm"
          />
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <UTable
            v-else
            :data="items"
            :columns="columns"
            :get-row-id="(row: RecordRow) => row.id"
          >
            <template #empty>
              <ListEmpty icon="i-lucide-contact-round" :title="search ? t('common.list.noMatches', { query: search }) : t('contacts.empty')">
                <UButton
                  v-if="search"
                  :label="t('common.list.clearSearch')"
                  color="neutral"
                  variant="outline"
                  @click="search = ''"
                />
              </ListEmpty>
            </template>
          </UTable>
          <div v-if="hasNext || hasPrev" class="flex items-center justify-end gap-2" data-testid="contacts-pager">
            <span class="text-sm text-muted">{{ t('common.entities.page', { page }) }}</span>
            <UButton
              :label="t('common.entities.previous')"
              color="neutral"
              variant="outline"
              :disabled="!hasPrev"
              data-testid="contacts-prev"
              @click="prevPage"
            />
            <UButton
              :label="t('common.entities.next')"
              color="neutral"
              variant="outline"
              :disabled="!hasNext"
              data-testid="contacts-next"
              @click="nextPage"
            />
          </div>
        </section>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
