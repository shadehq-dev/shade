<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { TeamRole, TeamMember } from '../../shared/auth'
import type { Paginated } from '../../../../kernel/common'

definePageMeta({ can: 'team.read', orManagesTeam: true })
const { t } = useI18n()
/**
 * Adding, changing and removing team members needs `team.manage`; `team.read` only lists them. An editor whose plugin role
 * manages others (plugin roles) sees and manages only those members: editors, invited, never given a password here.
 */
const admin = useCan()('team.manage')
const managed = !useCan()('team.read') && useManagesTeam().value
const manage = admin || managed
const roleName = useRoleName()
useSeoMeta({ title: () => t('team.list.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')
const RelativeTime = resolveComponent('RelativeTime')

/**
 * People who run the site (admins), people who edit content (editors) and AI team members (MCP, no password) are
 * listed apart, and for admins the team's groups (decision 0006 point 17). The tab is kept in the URL (`?role=`).
 */
type Tab = TeamRole | 'groups'
const tabs = computed<{ label: string, value: Tab, icon: string, description: string, empty: string }[]>(() => [
  { label: t('team.list.tabs.admin'), value: 'admin', icon: 'i-lucide-shield', description: t('team.list.descriptions.admin'), empty: t('team.list.empty.admin') },
  { label: t('team.list.tabs.editor'), value: 'editor', icon: 'i-lucide-pen-line', description: t('team.list.descriptions.editor'), empty: t('team.list.empty.editor') },
  { label: t('team.list.tabs.ai'), value: 'ai', icon: 'i-lucide-bot', description: t('team.list.descriptions.ai'), empty: t('team.list.empty.ai') },
  ...(admin ? [{ label: t('team.groups.tab'), value: 'groups' as const, icon: 'i-lucide-users-round', description: t('team.groups.intro'), empty: t('team.groups.none') }] : [])
])

const route = useRoute()
const router = useRouter()
const tab = computed<Tab>({
  // The members a plugin role manages are editors: no tabs for them.
  get: () => (managed ? 'editor' : tabs.value.find(item => item.value === route.query.role)?.value ?? 'admin'),
  set: value => void router.replace({ query: { ...route.query, role: value } })
})
const activeTab = computed(() => tabs.value.find(item => item.value === tab.value)!)
/** The members' role the list shows: on the Groups tab, none is shown (the editors stand in for the query). */
const role = computed<TeamRole>(() => tab.value === 'groups' ? 'editor' : tab.value)

const search = ref('')
const page = ref(1)
const debouncedSearch = refDebounced(search, 300)
watch([debouncedSearch, role], () => {
  page.value = 1
})

const { data, status, error, refresh } = useFetch<Paginated<TeamMember>>('/api/team', {
  query: { search: debouncedSearch, page, role },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const { teamMember: me } = useSession()
const toast = useToast()
const confirm = useConfirm()

const formOpen = ref(false)
/** The form gives a role and reactivates: for a member whose plugin role went (`needsRole`, plugin roles). */
const reactivating = ref(false)
const passwordOpen = ref(false)
const selected = ref<TeamMember | null>(null)

function openCreate() {
  selected.value = null
  reactivating.value = false
  formOpen.value = true
}

/** Someone else changed the member being edited: the list and the form read them again (gone from this tab: it closes). */
async function reloadSelected() {
  await refresh()
  const fresh = data.value.items.find(teamMember => teamMember.id === selected.value?.id)
  if (fresh) selected.value = fresh
  else formOpen.value = false
}

async function setActive(teamMember: TeamMember, active: boolean) {
  try {
    // The API refuses to deactivate the last admin or yourself, and ends the team member's sessions.
    await $fetch(`/api/team/${teamMember.id}`, { method: 'PATCH', body: { active } })
    toast.add({ title: active ? t('team.list.reactivated', { name: teamMember.name }) : t('team.list.deactivated', { name: teamMember.name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('team.list.updateFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function resetTwoFactor(teamMember: TeamMember) {
  const ok = await confirm({
    title: t('team.list.resetTwoFactorTitle', { name: teamMember.name }),
    description: t('team.list.resetTwoFactorDescription'),
    confirmLabel: t('team.list.actions.resetTwoFactor'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/team/${teamMember.id}/reset-two-factor`, { method: 'POST' })
    toast.add({ title: t('team.list.twoFactorReset', { name: teamMember.name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('team.list.updateFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Emails a link to choose a password, valid for seven days (known issue 3.5). */
async function invite(teamMember: TeamMember) {
  try {
    await $fetch(`/api/team/${teamMember.id}/invite`, { method: 'POST' })
    toast.add({ title: t('team.list.invited', { email: teamMember.email }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('team.list.inviteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Deletes the account for good (GDPR erasure). Their work stays; the API refuses yourself and the last admin. */
async function remove(teamMember: TeamMember) {
  const ok = await confirm({
    title: t('team.list.deleteTitle', { name: teamMember.name }),
    description: t('team.list.deleteDescription'),
    confirmLabel: t('team.list.actions.delete'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/team/${teamMember.id}`, { method: 'DELETE' })
    toast.add({ title: t('team.list.deleted', { name: teamMember.name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('team.list.updateFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

function rowActions(teamMember: TeamMember): DropdownMenuItem[] {
  const isMe = teamMember.id === me.value?.id
  // Passwords and two-factor stay with admins.
  if (managed) {
    return [
      { label: t('common.actions.edit'), icon: 'i-lucide-pencil', disabled: isMe, onSelect: () => {
        selected.value = teamMember
        formOpen.value = true
      } },
      ...(teamMember.active && !isMe ? [{ label: t('team.list.actions.invite'), icon: 'i-lucide-send', onSelect: () => invite(teamMember) }] : []),
      { type: 'separator' },
      teamMember.active
        ? { label: t('team.list.actions.deactivate'), icon: 'i-lucide-user-x', color: 'error', disabled: isMe, onSelect: () => setActive(teamMember, false) }
        : { label: t('team.list.actions.reactivate'), icon: 'i-lucide-user-check', onSelect: () => setActive(teamMember, true) },
      { label: t('team.list.actions.delete'), icon: 'i-lucide-trash-2', color: 'error', disabled: isMe, onSelect: () => remove(teamMember) }
    ]
  }
  return [
    {
      label: t('common.actions.edit'),
      icon: 'i-lucide-pencil',
      onSelect: () => {
        selected.value = teamMember
        reactivating.value = false
        formOpen.value = true
      }
    },
    {
      label: t('team.list.actions.setPassword'),
      icon: 'i-lucide-key-round',
      // AI team members have no password; your own is changed on the account page (it needs the current one).
      disabled: teamMember.role === 'ai' || isMe,
      onSelect: () => {
        selected.value = teamMember
        passwordOpen.value = true
      }
    },
    ...(teamMember.role !== 'ai' && teamMember.active && !isMe
      ? [{ label: t('team.list.actions.invite'), icon: 'i-lucide-send', onSelect: () => invite(teamMember) }]
      : []),
    ...(teamMember.twoFactorEnabled && !isMe
      ? [{ label: t('team.list.actions.resetTwoFactor'), icon: 'i-lucide-shield-off', onSelect: () => resetTwoFactor(teamMember) }]
      : []),
    { type: 'separator' },
    teamMember.active
      ? { label: t('team.list.actions.deactivate'), icon: 'i-lucide-user-x', color: 'error', disabled: isMe, onSelect: () => setActive(teamMember, false) }
      : teamMember.needsRole
        // Their plugin role went: they come back only with a role chosen now.
        ? { label: t('team.list.actions.giveRole'), icon: 'i-lucide-user-check', onSelect: () => {
            selected.value = teamMember
            reactivating.value = true
            formOpen.value = true
          } }
        : { label: t('team.list.actions.reactivate'), icon: 'i-lucide-user-check', onSelect: () => setActive(teamMember, true) },
    { label: t('team.list.actions.delete'), icon: 'i-lucide-trash-2', color: 'error', disabled: isMe, onSelect: () => remove(teamMember) }
  ]
}

const lastLogin = (member: TeamMember) => member.lastLoginAt ? h(RelativeTime, { value: member.lastLoginAt }) : t('team.list.never')
const columns = computed<TableColumn<TeamMember>[]>(() => [
  {
    accessorKey: 'name',
    header: t('team.fields.name'),
    cell: ({ row }) => h('div', undefined, [
      h('p', { class: 'flex items-center gap-2 font-medium text-highlighted' }, [
        row.original.name,
        // An editor's custom role (decision 0006).
        row.original.customRole ? h(UBadge, { variant: 'subtle', color: 'info', size: 'sm' }, () => roleName(row.original.customRole!)) : null
      ]),
      h('p', { class: 'text-muted' }, row.original.email),
      // On a phone the last sign-in goes under the address.
      phoneLine([`${t('team.list.columns.lastLogin')}: `, lastLogin(row.original)])
    ])
  },
  {
    accessorKey: 'active',
    header: t('team.list.columns.status'),
    cell: ({ row }) => row.original.needsRole
      ? h(UBadge, { variant: 'outline', color: 'warning' }, () => t('team.list.status.needsRole'))
      : h(UBadge, { variant: 'outline', color: row.original.active ? 'success' : 'neutral' }, () => row.original.active ? t('team.list.status.active') : t('team.list.status.inactive'))
  },
  {
    accessorKey: 'lastLoginAt',
    header: t('team.list.columns.lastLogin'),
    cell: ({ row }) => lastLogin(row.original),
    meta: wideOnly
  },
  ...(manage
    ? [{
        id: 'actions',
        cell: ({ row }: { row: { original: TeamMember } }) => h('div', { class: 'text-right' }, h(UDropdownMenu, { items: rowActions(row.original), content: { align: 'end' } }, () =>
          h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'class': 'ml-auto', 'aria-label': `${t('common.actions.more')}: ${row.original.name}` })
        ))
      }]
    : [])
])
</script>

<template>
  <UDashboardPanel id="teamMembers">
    <template #header>
      <UDashboardNavbar :title="t('team.list.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="manage && tab !== 'groups'"
            :label="role === 'ai' ? t('team.list.newAiAccount') : t('team.list.newTeamMember')"
            icon="i-lucide-plus"
            @click="openCreate"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UTabs
        v-if="!managed"
        v-model="tab"
        :items="tabs"
        :content="false"
        variant="link"
        class="w-full"
      />
      <TeamSignInProviders v-if="admin && tab !== 'groups'" />
      <TeamGroups v-if="tab === 'groups'" />
      <div v-else class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm text-muted">
          {{ managed ? t('team.list.managedIntro') : activeTab.description }}
        </p>
        <UInput
          v-model="search"
          icon="i-lucide-search"
          :placeholder="t('team.list.searchPlaceholder')"
          :aria-label="t('team.list.searchPlaceholder')"
          class="max-w-sm"
        />
      </div>

      <template v-if="tab !== 'groups'">
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <!-- Rows keyed by the member, not their place: a row's open Actions menu stays with that member when the list
             refreshes (a search, a change), instead of closing or acting on whoever moved into that place. -->
        <UTable
          v-else
          :data="data.items"
          :columns="columns"
          :loading="status === 'pending'"
          :get-row-id="(member: TeamMember) => member.id"
          class="shrink-0"
        >
          <template #loading>
            <ListLoading />
          </template>
          <template #empty>
            <ListEmpty icon="i-lucide-users" :title="search ? t('common.list.noMatches', { query: search }) : activeTab.empty" :description="search ? undefined : activeTab.description">
              <UButton
                v-if="search"
                :label="t('common.list.clearSearch')"
                color="neutral"
                variant="outline"
                @click="search = ''"
              />
              <UButton
                v-else-if="manage"
                :label="role === 'ai' ? t('team.list.newAiAccount') : t('team.list.newTeamMember')"
                icon="i-lucide-plus"
                @click="openCreate"
              />
            </ListEmpty>
          </template>
        </UTable>

        <TeamMemberFormModal
          v-model:open="formOpen"
          :team-member="selected"
          :default-role="role"
          :self="!!selected && selected.id === me?.id"
          :managed="managed"
          :reactivate="reactivating"
          @saved="() => refresh()"
          @stale="reloadSelected"
        />
        <TeamMemberPasswordModal
          v-model:open="passwordOpen"
          :team-member="selected"
          @saved="toast.add({ title: t('team.list.passwordSet', { name: selected?.name }), color: 'success' })"
        />

        <ListPager v-model:page="page" :total="data.total" :per-page="data.perPage" />
      </template>
    </template>
  </UDashboardPanel>
</template>
