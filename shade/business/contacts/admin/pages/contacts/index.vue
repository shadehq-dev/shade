<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Contact } from '../../../shared/contacts'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'private.read' })

/**
 * The People screen (decision 0002 point 24): every person a plugin met by email address, with or without an account.
 * A contact opens with what each plugin keeps about them, in a panel per plugin.
 */
const { t } = useI18n()
useSeoMeta({ title: () => t('contacts.title') })

const search = ref('')
const { list, page, error, refresh } = useApiList<Contact>('/api/contacts', { query: () => ({ search: search.value }) })

const UBadge = resolveComponent('UBadge')
const ULink = resolveComponent('ULink')
const RelativeTime = resolveComponent('RelativeTime')
const status = (contact: Contact) => h(UBadge, { variant: 'subtle', color: contact.confirmedAt ? 'success' : 'neutral' }, () => contact.confirmedAt ? t('contacts.confirmed') : t('contacts.unconfirmed'))
const columns = computed<TableColumn<Contact>[]>(() => [
  {
    accessorKey: 'email',
    header: t('contacts.columns.email'),
    cell: ({ row }) => [
      h(ULink, { to: `/contacts/${row.original.id}`, class: 'font-medium text-highlighted [overflow-wrap:anywhere]' }, () => row.original.email),
      phoneLine([status(row.original), ' · ', h(RelativeTime, { value: row.original.createdAt })])
    ]
  },
  { accessorKey: 'confirmedAt', header: t('contacts.columns.status'), cell: ({ row }) => status(row.original), meta: wideOnly },
  { accessorKey: 'accountId', header: t('contacts.columns.account'), cell: ({ row }) => row.original.accountId ? t('contacts.hasAccount') : t('contacts.noAccount'), meta: wideOnly },
  { accessorKey: 'createdAt', header: t('contacts.columns.since'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }), meta: wideOnly }
])
</script>

<template>
  <UDashboardPanel id="contacts">
    <template #header>
      <UDashboardNavbar :title="t('contacts.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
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
            :data="list.items"
            :columns="columns"
            :get-row-id="(contact: Contact) => contact.id"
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
          <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
        </section>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
