<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Account, AccountSettingsView } from '../../shared/accounts'
import type { MyOrganisation } from '../../shared/organisations'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'private.read' })

/**
 * Accounts (decisions 0006, 0011): switching them on (needs email), and the people who signed up. Per
 * account an admin can help: send the confirmation email again, send a link to choose a password (which confirms the
 * address once used and ends every session; an admin never confirms an address by hand, decision 0006), correct the
 * name, sign them out everywhere, or delete the account when someone asks (GDPR). Admins also give and take the
 * account roles plugins declare (decision 0011, `accounts.roles`). Accounts sign up and in on the site's /account
 * page.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('accounts.title') })

const { data: settings, refresh: refreshSettings } = await useFetch<AccountSettingsView>('/api/accounts/settings')
const search = ref('')
const { list, page, error, refresh } = useApiList<Account>('/api/accounts', { query: () => ({ search: search.value }) })

async function setEnabled(enabled: boolean) {
  try {
    await $fetch('/api/accounts/settings', { method: 'PUT', body: { enabled } })
    await refreshSettings()
    toast.add({ title: enabled ? t('accounts.switchedOn') : t('accounts.switchedOff'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('accounts.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Whether accounts may start organisations of their own from the site (decision 0054); off: only the team does. */
async function setCreateOrganisations(createOrganisations: boolean) {
  try {
    await $fetch('/api/accounts/settings', { method: 'PUT', body: { createOrganisations } })
    await refreshSettings()
    toast.add({ title: t('accounts.organisations.settingSaved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('accounts.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** The account whose organisations are open (decision 0054), and those organisations. */
const withOrganisations = ref<Account | null>(null)
const accountOrganisations = ref<MyOrganisation[] | null>(null)
async function showOrganisations(account: Account) {
  withOrganisations.value = account
  accountOrganisations.value = null
  try {
    accountOrganisations.value = await $fetch<MyOrganisation[]>(`/api/accounts/${account.id}/organisations`)
  } catch (error) {
    withOrganisations.value = null
    toast.add({ title: t('accounts.help.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove(account: Account) {
  const ok = await confirm({
    title: t('accounts.delete.title', { name: account.name }),
    description: t('accounts.delete.description'),
    confirmLabel: t('accounts.delete.confirm'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/accounts/${account.id}`, { method: 'DELETE' })
    toast.add({ title: t('accounts.delete.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('accounts.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Runs a helping action and refreshes the list; toasts what happened. */
async function help(run: () => Promise<unknown>, done: string) {
  try {
    await run()
    toast.add({ title: done, color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('accounts.help.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const renaming = ref<Account | null>(null)
const newName = ref('')
function rename(account: Account) {
  renaming.value = account
  newName.value = account.name
}
async function saveName() {
  const account = renaming.value
  if (!account || !newName.value.trim()) return
  renaming.value = null
  const name = newName.value.trim()
  await help(async () => {
    await $fetch(`/api/accounts/${account.id}`, { method: 'PATCH', body: { name } })
  }, t('accounts.help.renamed'))
}

/** The account whose roles are open (decision 0011). */
const withRoles = ref<Account | null>(null)
const rolesOpen = computed({
  get: () => !!withRoles.value,
  set: (open: boolean) => {
    if (!open) withRoles.value = null
  }
})

function actionsOf(account: Account) {
  return [
    ...(can('accounts.roles')
      ? [{ label: t('accounts.roles.menu'), icon: 'i-lucide-users-round', onSelect: () => { withRoles.value = account } }]
      : []),
    ...(can('accounts.organisations.read')
      ? [{ label: t('accounts.organisations.menu'), icon: 'i-lucide-building-2', onSelect: () => showOrganisations(account) }]
      : []),
    ...(account.emailVerified
      ? []
      : [{ label: t('accounts.help.resend'), icon: 'i-lucide-send', onSelect: () => help(async () => { await $fetch(`/api/accounts/${account.id}/resend-confirmation`, { method: 'POST' }) }, t('accounts.help.resent')) }]),
    { label: t('accounts.help.passwordLink'), icon: 'i-lucide-key-round', onSelect: () => help(async () => { await $fetch(`/api/accounts/${account.id}/password-link`, { method: 'POST' }) }, t('accounts.help.passwordLinkSent')) },
    { label: t('accounts.help.rename'), icon: 'i-lucide-pencil', onSelect: () => rename(account) },
    ...(account.sessions
      ? [{ label: t('accounts.help.signOut'), icon: 'i-lucide-log-out', onSelect: () => help(async () => { await $fetch(`/api/accounts/${account.id}/sign-out`, { method: 'POST' }) }, t('accounts.help.signedOut')) }]
      : []),
    { label: t('accounts.delete.label', { name: account.name }), icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => remove(account) }
  ]
}

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')
const RelativeTime = resolveComponent('RelativeTime')
const columns = computed<TableColumn<Account>[]>(() => [
  { accessorKey: 'name', header: t('accounts.columns.name') },
  { accessorKey: 'email', header: t('accounts.columns.email') },
  {
    accessorKey: 'emailVerified',
    header: t('accounts.columns.status'),
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: row.original.emailVerified ? 'success' : 'neutral' }, () => row.original.emailVerified ? t('accounts.confirmed') : t('accounts.unconfirmed'))
  },
  { accessorKey: 'sessions', header: t('accounts.columns.sessions'), cell: ({ row }) => t('accounts.sessions', row.original.sessions) },
  { accessorKey: 'createdAt', header: t('accounts.columns.since'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }) },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => can('settings.update') || can('accounts.roles') || can('accounts.organisations.read')
      ? h(UDropdownMenu, { items: actionsOf(row.original), content: { align: 'end' } }, () =>
          h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('accounts.help.menu', { name: row.original.name }) }))
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="accounts">
    <template #header>
      <UDashboardNavbar :title="t('accounts.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage>
        <UPageCard :title="t('accounts.accounts')" :description="t('accounts.intro')" variant="subtle">
          <USwitch
            :model-value="settings?.enabled ?? false"
            :label="t('accounts.on')"
            :disabled="!can('settings.update') || (!settings?.enabled && !settings?.emailReady)"
            @update:model-value="setEnabled($event)"
          />
          <SettingRow
            v-if="settings?.enabled"
            :model-value="settings?.createOrganisations ?? false"
            :label="t('accounts.organisations.setting')"
            :description="t('accounts.organisations.settingHelp')"
            :disabled="!can('settings.update')"
            @update:model-value="setCreateOrganisations($event)"
          />
          <p v-if="!settings?.emailReady" class="text-sm text-muted">
            {{ t('accounts.needsEmail') }}
            <ULink to="/email" class="text-primary underline underline-offset-2">
              {{ t('accounts.setUpEmail') }}
            </ULink>
          </p>
        </UPageCard>

        <section class="flex flex-col gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('accounts.search')"
            :aria-label="t('accounts.search')"
            class="max-w-sm"
          />
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <!-- Rows keyed by the account, so a row's open menu stays with them when the list refreshes. -->
          <UTable
            v-else
            :data="list.items"
            :columns="columns"
            :get-row-id="(account: Account) => account.id"
          >
            <template #empty>
              <ListEmpty icon="i-lucide-users" :title="search ? t('common.list.noMatches', { query: search }) : t('accounts.empty')">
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
          <UModal :open="!!renaming" :title="t('accounts.help.rename')" @update:open="(open: boolean) => !open && (renaming = null)">
            <template #body>
              <form class="flex flex-col gap-3" @submit.prevent="saveName">
                <UFormField :label="t('accounts.columns.name')">
                  <UInput
                    v-model="newName"
                    :maxlength="120"
                    class="w-full"
                    autofocus
                  />
                </UFormField>
                <div class="flex justify-end gap-2">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    :label="t('common.actions.cancel')"
                    @click="renaming = null"
                  />
                  <UButton type="submit" :label="t('common.actions.save')" :disabled="!newName.trim()" />
                </div>
              </form>
            </template>
          </UModal>
          <AccountRolesModal v-if="withRoles" v-model:open="rolesOpen" :account="withRoles" />
          <UModal
            :open="!!withOrganisations"
            :title="t('accounts.organisations.of', { name: withOrganisations?.name ?? '' })"
            @update:open="(open: boolean) => !open && (withOrganisations = null)"
          >
            <template #body>
              <ListLoading v-if="!accountOrganisations" />
              <p v-else-if="!accountOrganisations.length" class="text-sm text-muted">
                {{ t('accounts.organisations.none') }}
              </p>
              <ul v-else class="flex flex-col gap-2">
                <li v-for="one in accountOrganisations" :key="one.id" class="flex items-center justify-between gap-3">
                  <ULink :to="`/organisations/${one.id}`" class="font-medium text-highlighted [overflow-wrap:anywhere]">
                    {{ one.name }}
                  </ULink>
                  <span class="text-sm text-muted">{{ t(`accounts.organisations.ranks.${one.rank}`) }}</span>
                </li>
              </ul>
            </template>
          </UModal>
          <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
        </section>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
