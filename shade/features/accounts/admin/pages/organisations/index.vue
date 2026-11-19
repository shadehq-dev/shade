<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Organisation, OrganisationSummary } from '../../../shared/organisations'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'accounts.organisations.read' })

/**
 * Organisations (decision 0054): the companies, clubs or schools accounts belong to. Never a tenant: an organisation has
 * no admin, settings or content of its own. The team starts one by naming its first owner; accounts start their own
 * from the site only where the Accounts screen allows it.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('accounts.organisations.title') })

const search = ref('')
const { list, page, error, refresh } = useApiList<OrganisationSummary>('/api/organisations', { query: () => ({ search: search.value }) })

const starting = ref(false)
const form = reactive({ name: '', owner: '' })
async function start() {
  try {
    const made = await $fetch<Organisation>('/api/organisations', { method: 'POST', body: { name: form.name, owner: form.owner } })
    starting.value = false
    toast.add({ title: t('accounts.organisations.started'), color: 'success' })
    await navigateTo(`/organisations/${made.id}`)
  } catch (error) {
    toast.add({ title: t('accounts.organisations.startFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
function openStart() {
  form.name = ''
  form.owner = ''
  starting.value = true
}

const ULink = resolveComponent('ULink')
const RelativeTime = resolveComponent('RelativeTime')
const columns = computed<TableColumn<OrganisationSummary>[]>(() => [
  {
    accessorKey: 'name',
    header: t('accounts.organisations.columns.name'),
    cell: ({ row }) => [
      h(ULink, { to: `/organisations/${row.original.id}`, class: 'font-medium text-highlighted [overflow-wrap:anywhere]' }, () => row.original.name),
      phoneLine([t('accounts.organisations.memberCount', row.original.members)])
    ]
  },
  { accessorKey: 'members', header: t('accounts.organisations.columns.members'), cell: ({ row }) => t('accounts.organisations.memberCount', row.original.members), meta: wideOnly },
  { accessorKey: 'createdAt', header: t('accounts.organisations.columns.since'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }), meta: wideOnly }
])
</script>

<template>
  <UDashboardPanel id="organisations">
    <template #header>
      <UDashboardNavbar :title="t('accounts.organisations.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage>
        <PageHeader :lead="t('accounts.organisations.intro')">
          <template v-if="can('accounts.organisations.manage')" #actions>
            <UButton icon="i-lucide-plus" :label="t('accounts.organisations.start')" @click="openStart" />
          </template>
        </PageHeader>
        <section class="flex flex-col gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('accounts.organisations.search')"
            :aria-label="t('accounts.organisations.search')"
            class="max-w-sm"
          />
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <UTable
            v-else
            :data="list.items"
            :columns="columns"
            :get-row-id="(organisation: OrganisationSummary) => organisation.id"
          >
            <template #empty>
              <ListEmpty icon="i-lucide-building-2" :title="search ? t('common.list.noMatches', { query: search }) : t('accounts.organisations.empty')">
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
        <UModal v-model:open="starting" :title="t('accounts.organisations.start')" :description="t('accounts.organisations.startIntro')">
          <template #body>
            <form class="flex flex-col gap-3" @submit.prevent="start">
              <UFormField :label="t('accounts.organisations.columns.name')" required>
                <UInput
                  v-model="form.name"
                  :maxlength="120"
                  class="w-full"
                  autofocus
                />
              </UFormField>
              <UFormField :label="t('accounts.organisations.owner')" :description="t('accounts.organisations.ownerHelp')" required>
                <UInput
                  v-model="form.owner"
                  type="email"
                  :maxlength="320"
                  class="w-full"
                  autocomplete="off"
                />
              </UFormField>
              <div class="flex justify-end gap-2">
                <UButton
                  color="neutral"
                  variant="ghost"
                  :label="t('common.actions.cancel')"
                  @click="starting = false"
                />
                <UButton type="submit" :label="t('accounts.organisations.start')" :disabled="!form.name.trim() || !form.owner.trim()" />
              </div>
            </form>
          </template>
        </UModal>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
