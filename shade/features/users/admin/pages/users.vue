<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { User, UserAccountSettingsView } from '../../shared/users'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'private.read' })

/**
 * User accounts (decisions 0006, 0011): switching them on (needs email), and the people who signed up. Per
 * user an admin can help: send the confirmation email again, send a link to choose a password (which confirms the
 * address once used and ends every session; an admin never confirms an address by hand, decision 0006), correct the
 * name, sign them out everywhere, or delete the account when someone asks (GDPR). Admins also give and take the
 * user roles plugins declare (decision 0011, `users.roles`). Users sign up and in on the site's /account
 * page.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('users.title') })

const { data: settings, refresh: refreshSettings } = await useFetch<UserAccountSettingsView>('/api/users/settings')
const search = ref('')
const { list, page, error, refresh } = useApiList<User>('/api/users', { query: () => ({ search: search.value }) })

async function setEnabled(enabled: boolean) {
  try {
    await $fetch('/api/users/settings', { method: 'PUT', body: { enabled } })
    await refreshSettings()
    toast.add({ title: enabled ? t('users.switchedOn') : t('users.switchedOff'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('users.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove(user: User) {
  const ok = await confirm({
    title: t('users.delete.title', { name: user.name }),
    description: t('users.delete.description'),
    confirmLabel: t('users.delete.confirm'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/users/${user.id}`, { method: 'DELETE' })
    toast.add({ title: t('users.delete.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('users.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Runs a helping action and refreshes the list; toasts what happened. */
async function help(run: () => Promise<unknown>, done: string) {
  try {
    await run()
    toast.add({ title: done, color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('users.help.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const renaming = ref<User | null>(null)
const newName = ref('')
function rename(user: User) {
  renaming.value = user
  newName.value = user.name
}
async function saveName() {
  const user = renaming.value
  if (!user || !newName.value.trim()) return
  renaming.value = null
  const name = newName.value.trim()
  await help(async () => {
    await $fetch(`/api/users/${user.id}`, { method: 'PATCH', body: { name } })
  }, t('users.help.renamed'))
}

/** The user whose roles are open (decision 0011). */
const withRoles = ref<User | null>(null)
const rolesOpen = computed({
  get: () => !!withRoles.value,
  set: (open: boolean) => {
    if (!open) withRoles.value = null
  }
})

function actionsOf(user: User) {
  return [
    ...(can('users.roles')
      ? [{ label: t('users.roles.menu'), icon: 'i-lucide-users-round', onSelect: () => { withRoles.value = user } }]
      : []),
    ...(user.emailVerified
      ? []
      : [{ label: t('users.help.resend'), icon: 'i-lucide-send', onSelect: () => help(async () => { await $fetch(`/api/users/${user.id}/resend-confirmation`, { method: 'POST' }) }, t('users.help.resent')) }]),
    { label: t('users.help.passwordLink'), icon: 'i-lucide-key-round', onSelect: () => help(async () => { await $fetch(`/api/users/${user.id}/password-link`, { method: 'POST' }) }, t('users.help.passwordLinkSent')) },
    { label: t('users.help.rename'), icon: 'i-lucide-pencil', onSelect: () => rename(user) },
    ...(user.sessions
      ? [{ label: t('users.help.signOut'), icon: 'i-lucide-log-out', onSelect: () => help(async () => { await $fetch(`/api/users/${user.id}/sign-out`, { method: 'POST' }) }, t('users.help.signedOut')) }]
      : []),
    { label: t('users.delete.label', { name: user.name }), icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => remove(user) }
  ]
}

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')
const RelativeTime = resolveComponent('RelativeTime')
const columns = computed<TableColumn<User>[]>(() => [
  { accessorKey: 'name', header: t('users.columns.name') },
  { accessorKey: 'email', header: t('users.columns.email') },
  {
    accessorKey: 'emailVerified',
    header: t('users.columns.status'),
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: row.original.emailVerified ? 'success' : 'neutral' }, () => row.original.emailVerified ? t('users.confirmed') : t('users.unconfirmed'))
  },
  { accessorKey: 'sessions', header: t('users.columns.sessions'), cell: ({ row }) => t('users.sessions', row.original.sessions) },
  { accessorKey: 'createdAt', header: t('users.columns.since'), cell: ({ row }) => h(RelativeTime, { value: row.original.createdAt }) },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => can('settings.update') || can('users.roles')
      ? h(UDropdownMenu, { items: actionsOf(row.original), content: { align: 'end' } }, () =>
          h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('users.help.menu', { name: row.original.name }) }))
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="users">
    <template #header>
      <UDashboardNavbar :title="t('users.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <UPageCard :title="t('users.accounts')" :description="t('users.intro')" variant="subtle">
          <USwitch
            :model-value="settings?.enabled ?? false"
            :label="t('users.on')"
            :disabled="!can('settings.update') || (!settings?.enabled && !settings?.emailReady)"
            @update:model-value="setEnabled($event)"
          />
          <p v-if="!settings?.emailReady" class="text-sm text-muted">
            {{ t('users.needsEmail') }}
            <ULink to="/email" class="text-primary underline underline-offset-2">
              {{ t('users.setUpEmail') }}
            </ULink>
          </p>
        </UPageCard>

        <section class="flex flex-col gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('users.search')"
            :aria-label="t('users.search')"
            class="max-w-sm"
          />
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <!-- Rows keyed by the user, so a row's open menu stays with them when the list refreshes. -->
          <UTable
            v-else
            :data="list.items"
            :columns="columns"
            :get-row-id="(user: User) => user.id"
          >
            <template #empty>
              <ListEmpty icon="i-lucide-users" :title="search ? t('common.list.noMatches', { query: search }) : t('users.empty')">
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
          <UModal :open="!!renaming" :title="t('users.help.rename')" @update:open="(open: boolean) => !open && (renaming = null)">
            <template #body>
              <form class="flex flex-col gap-3" @submit.prevent="saveName">
                <UFormField :label="t('users.columns.name')">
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
          <UserRolesModal v-if="withRoles" v-model:open="rolesOpen" :user="withRoles" />
          <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
