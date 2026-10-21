<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { UserRole, User } from '../../shared/auth'
import type { Paginated } from '../../../../platform/common'

definePageMeta({ can: 'users.read' })
const { t } = useI18n()
/** Adding, changing and removing users needs `users.manage`; `users.read` only lists them. */
const manage = useCan()('users.manage')
useSeoMeta({ title: () => t('users.list.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')

/**
 * People who run the site (admins), people who edit content (editors) and AI accounts (MCP, no password) are
 * listed apart. The tab is kept in the URL (`?role=`).
 */
const tabs = computed<{ label: string, value: UserRole, icon: string, description: string, empty: string }[]>(() => [
  { label: t('users.list.tabs.admin'), value: 'admin', icon: 'i-lucide-shield', description: t('users.list.descriptions.admin'), empty: t('users.list.empty.admin') },
  { label: t('users.list.tabs.editor'), value: 'editor', icon: 'i-lucide-pen-line', description: t('users.list.descriptions.editor'), empty: t('users.list.empty.editor') },
  { label: t('users.list.tabs.ai'), value: 'ai', icon: 'i-lucide-bot', description: t('users.list.descriptions.ai'), empty: t('users.list.empty.ai') }
])

const route = useRoute()
const router = useRouter()
const role = computed<UserRole>({
  get: () => tabs.value.find(tab => tab.value === route.query.role)?.value ?? 'admin',
  set: value => void router.replace({ query: { ...route.query, role: value } })
})
const activeTab = computed(() => tabs.value.find(tab => tab.value === role.value)!)

const search = ref('')
const page = ref(1)
const debouncedSearch = refDebounced(search, 300)
watch([debouncedSearch, role], () => {
  page.value = 1
})

const { data, status, error, refresh } = useFetch<Paginated<User>>('/api/users', {
  query: { search: debouncedSearch, page, role },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const { user: me } = useSession()
const toast = useToast()
const confirm = useConfirm()

const formOpen = ref(false)
const passwordOpen = ref(false)
const selected = ref<User | null>(null)

function openCreate() {
  selected.value = null
  formOpen.value = true
}

async function setActive(user: User, active: boolean) {
  try {
    // The API refuses to deactivate the last admin or yourself, and ends the user's sessions.
    await $fetch(`/api/users/${user.id}`, { method: 'PATCH', body: { active } })
    toast.add({ title: active ? t('users.list.reactivated', { name: user.name }) : t('users.list.deactivated', { name: user.name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('users.list.updateFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function resetTwoFactor(user: User) {
  const ok = await confirm({
    title: t('users.list.resetTwoFactorTitle', { name: user.name }),
    description: t('users.list.resetTwoFactorDescription'),
    confirmLabel: t('users.list.actions.resetTwoFactor'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/users/${user.id}/reset-two-factor`, { method: 'POST' })
    toast.add({ title: t('users.list.twoFactorReset', { name: user.name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('users.list.updateFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Emails a link to choose a password, valid for seven days (known issue 3.5). */
async function invite(user: User) {
  try {
    await $fetch(`/api/users/${user.id}/invite`, { method: 'POST' })
    toast.add({ title: t('users.list.invited', { email: user.email }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('users.list.inviteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Deletes the account for good (GDPR erasure). Their work stays; the API refuses yourself and the last admin. */
async function remove(user: User) {
  const ok = await confirm({
    title: t('users.list.deleteTitle', { name: user.name }),
    description: t('users.list.deleteDescription'),
    confirmLabel: t('users.list.actions.delete'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/users/${user.id}`, { method: 'DELETE' })
    toast.add({ title: t('users.list.deleted', { name: user.name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('users.list.updateFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

function rowActions(user: User): DropdownMenuItem[] {
  const isMe = user.id === me.value?.id
  return [
    {
      label: t('common.actions.edit'),
      icon: 'i-lucide-pencil',
      onSelect: () => {
        selected.value = user
        formOpen.value = true
      }
    },
    {
      label: t('users.list.actions.setPassword'),
      icon: 'i-lucide-key-round',
      // AI users have no password; your own is changed on the account page (it needs the current one).
      disabled: user.role === 'ai' || isMe,
      onSelect: () => {
        selected.value = user
        passwordOpen.value = true
      }
    },
    ...(user.role !== 'ai' && user.active && !isMe
      ? [{ label: t('users.list.actions.invite'), icon: 'i-lucide-send', onSelect: () => invite(user) }]
      : []),
    ...(user.twoFactorEnabled && !isMe
      ? [{ label: t('users.list.actions.resetTwoFactor'), icon: 'i-lucide-shield-off', onSelect: () => resetTwoFactor(user) }]
      : []),
    { type: 'separator' },
    user.active
      ? { label: t('users.list.actions.deactivate'), icon: 'i-lucide-user-x', color: 'error', disabled: isMe, onSelect: () => setActive(user, false) }
      : { label: t('users.list.actions.reactivate'), icon: 'i-lucide-user-check', onSelect: () => setActive(user, true) },
    { label: t('users.list.actions.delete'), icon: 'i-lucide-trash-2', color: 'error', disabled: isMe, onSelect: () => remove(user) }
  ]
}

const columns = computed<TableColumn<User>[]>(() => [
  {
    accessorKey: 'name',
    header: t('users.fields.name'),
    cell: ({ row }) => h('div', undefined, [
      h('p', { class: 'flex items-center gap-2 font-medium text-highlighted' }, [
        row.original.name,
        // An editor's custom role (decision 0006).
        row.original.customRole ? h(UBadge, { variant: 'subtle', color: 'info', size: 'sm' }, () => row.original.customRole!.name) : null
      ]),
      h('p', { class: 'text-muted' }, row.original.email)
    ])
  },
  {
    accessorKey: 'active',
    header: t('users.list.columns.status'),
    cell: ({ row }) => h(UBadge, { variant: 'outline', color: row.original.active ? 'success' : 'neutral' }, () => row.original.active ? t('users.list.status.active') : t('users.list.status.inactive'))
  },
  {
    accessorKey: 'lastLoginAt',
    header: t('users.list.columns.lastLogin'),
    cell: ({ row }) => (row.original.lastLoginAt ? timeAgo(row.original.lastLoginAt) : t('users.list.never'))
  },
  ...(manage
    ? [{
        id: 'actions',
        cell: ({ row }: { row: { original: User } }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
          h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'class': 'ml-auto', 'aria-label': `${t('common.actions.more')}: ${row.original.name}` })
        ))
      }]
    : [])
])
</script>

<template>
  <UDashboardPanel id="users">
    <template #header>
      <UDashboardNavbar :title="t('users.list.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="manage"
            :label="role === 'ai' ? t('users.list.newAiAccount') : t('users.list.newUser')"
            icon="i-lucide-plus"
            @click="openCreate"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UTabs
        v-model="role"
        :items="tabs"
        :content="false"
        variant="link"
        class="w-full"
      />
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm text-muted">
          {{ activeTab.description }}
        </p>
        <UInput
          v-model="search"
          icon="i-lucide-search"
          :placeholder="t('users.list.searchPlaceholder')"
          :aria-label="t('users.list.searchPlaceholder')"
          class="max-w-sm"
        />
      </div>

      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable
        v-else
        :data="data.items"
        :columns="columns"
        :loading="status === 'pending'"
        class="shrink-0"
      >
        <template #loading>
          <ListLoading />
        </template>
        <template #empty>
          <ListEmpty icon="i-lucide-users" :title="search ? t('users.list.noMatches') : activeTab.empty" />
        </template>
      </UTable>

      <UserFormModal
        v-model:open="formOpen"
        :user="selected"
        :default-role="role"
        :self="!!selected && selected.id === me?.id"
        @saved="() => refresh()"
      />
      <UserPasswordModal
        v-model:open="passwordOpen"
        :user="selected"
        @saved="toast.add({ title: t('users.list.passwordSet', { name: selected?.name }), color: 'success' })"
      />

      <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />
    </template>
  </UDashboardPanel>
</template>
