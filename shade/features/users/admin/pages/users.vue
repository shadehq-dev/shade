<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { Role, User } from '../../shared/auth'
import type { Paginated } from '../../../../platform/common'

useSeoMeta({ title: 'Users' })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')

/**
 * People who run the site (admins), people who edit content (editors) and AI accounts (MCP, no password) are
 * listed apart. The tab is kept in the URL (`?role=`).
 */
const tabs: { label: string, value: Role, icon: string, description: string, empty: string }[] = [
  { label: 'Admins', value: 'admin', icon: 'i-lucide-shield', description: 'Manage everything: users, tokens, theme and settings.', empty: 'No admins yet.' },
  { label: 'Editors', value: 'editor', icon: 'i-lucide-pen-line', description: 'Write, publish and manage media. No site settings.', empty: 'No editors yet.' },
  { label: 'AI accounts', value: 'ai', icon: 'i-lucide-bot', description: 'Connect over MCP with an API token. Drafts only, never publish.', empty: 'No AI accounts yet.' }
]

const route = useRoute()
const router = useRouter()
const role = computed<Role>({
  get: () => tabs.find(tab => tab.value === route.query.role)?.value ?? 'admin',
  set: value => void router.replace({ query: { ...route.query, role: value } })
})
const activeTab = computed(() => tabs.find(tab => tab.value === role.value)!)

const search = ref('')
const page = ref(1)
const debouncedSearch = refDebounced(search, 300)
watch([debouncedSearch, role], () => {
  page.value = 1
})

const { data, status, refresh } = useFetch<Paginated<User>>('/api/users', {
  query: { search: debouncedSearch, page, role },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const { user: me } = useSession()
const toast = useToast()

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
    toast.add({ title: active ? `${user.name} reactivated` : `${user.name} deactivated`, color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: 'Could not update the user', description: apiErrorMessage(error), color: 'error' })
  }
}

function rowActions(user: User): DropdownMenuItem[] {
  const isMe = user.id === me.value?.id
  return [
    {
      label: 'Edit',
      icon: 'i-lucide-pencil',
      onSelect: () => {
        selected.value = user
        formOpen.value = true
      }
    },
    {
      label: 'Set password',
      icon: 'i-lucide-key-round',
      // AI users have no password; your own is changed on the account page (it needs the current one).
      disabled: user.role === 'ai' || isMe,
      onSelect: () => {
        selected.value = user
        passwordOpen.value = true
      }
    },
    { type: 'separator' },
    user.active
      ? { label: 'Deactivate', icon: 'i-lucide-user-x', color: 'error', disabled: isMe, onSelect: () => setActive(user, false) }
      : { label: 'Reactivate', icon: 'i-lucide-user-check', onSelect: () => setActive(user, true) }
  ]
}

const columns: TableColumn<User>[] = [
  {
    accessorKey: 'name',
    header: 'Name',
    cell: ({ row }) => h('div', undefined, [
      h('p', { class: 'font-medium text-highlighted' }, row.original.name),
      h('p', { class: 'text-muted' }, row.original.email)
    ])
  },
  {
    accessorKey: 'active',
    header: 'Status',
    cell: ({ row }) => h(UBadge, { variant: 'outline', color: row.original.active ? 'success' : 'neutral' }, () => row.original.active ? 'Active' : 'Inactive')
  },
  {
    accessorKey: 'lastLoginAt',
    header: 'Last login',
    cell: ({ row }) => (row.original.lastLoginAt ? timeAgo(row.original.lastLoginAt) : 'Never')
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
      h(UButton, { icon: 'i-lucide-ellipsis-vertical', color: 'neutral', variant: 'ghost', class: 'ml-auto' })
    ))
  }
]
</script>

<template>
  <UDashboardPanel id="users">
    <template #header>
      <UDashboardNavbar title="Users">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton :label="role === 'ai' ? 'New AI account' : 'New user'" icon="i-lucide-plus" @click="openCreate" />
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
          placeholder="Search name or email…"
          class="max-w-sm"
        />
      </div>

      <UTable
        :data="data.items"
        :columns="columns"
        :loading="status === 'pending'"
        :empty="search ? 'No matches.' : activeTab.empty"
        class="shrink-0"
      />

      <UserFormModal
        v-model:open="formOpen"
        :user="selected"
        :default-role="role"
        @saved="() => refresh()"
      />
      <UserPasswordModal
        v-model:open="passwordOpen"
        :user="selected"
        @saved="toast.add({ title: `Password set for ${selected?.name}`, color: 'success' })"
      />

      <div v-if="data.total > data.perPage" class="flex justify-end">
        <UPagination
          v-model:page="page"
          :items-per-page="data.perPage"
          :total="data.total"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
