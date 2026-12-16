<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Organisation, OrganisationInvite, OrganisationKept, OrganisationMember, OrganisationRank } from '../../../shared/organisations'

definePageMeta({ can: 'accounts.organisations.read' })

/**
 * One organisation (decision 0009 point 28): its members with their Membership (owner, manager or member), its open
 * invitations, and inviting, changing, removing, renaming and deleting for the team. The rules are the organisation's
 * own: it always keeps an owner, so the last one can't be removed or given another place.
 */
const { t, te } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const route = useRoute()
const id = computed(() => String(route.params.id))
// The members and invitations come paged (RS5i): each list's page is a query parameter of the fetch.
const membersPage = ref(1)
const invitesPage = ref(1)
const { data: organisation, error, refresh } = await useFetch<Organisation>(() => `/api/organisations/${id.value}`, {
  query: { membersPage: membersPage.value, invitesPage: invitesPage.value }
})
useSeoMeta({ title: () => organisation.value?.name ?? t('accounts.organisations.title') })
const manages = computed(() => can('accounts.organisations.manage'))

// What each module keeps for the organisation (decision 0009 point 28), a panel per module, each shown only to whom may
// perform its `requires` and in its own error boundary. Read-only all the way down.
const { organisationPanels } = useModuleParts()
const shown = computed(() => organisation.value ? readonly({ id: organisation.value.id, name: organisation.value.name }) : null)

const RANKS: OrganisationRank[] = ['owner', 'manager', 'member']
const rankItems = computed(() => RANKS.map(rank => ({ label: t(`accounts.organisations.ranks.${rank}`), value: rank })))

/** Runs one change, shows the organisation as it is afterwards, and toasts what happened. */
async function change(run: () => Promise<Organisation>, done: string) {
  try {
    organisation.value = await run()
    toast.add({ title: done, color: 'success' })
  } catch (error) {
    toast.add({ title: t('accounts.organisations.failed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  }
}

const base = () => `/api/organisations/${id.value}`
const setRank = (member: OrganisationMember, rank: OrganisationRank) => change(() => $fetch<Organisation>(`${base()}/members/${member.accountId}`, { method: 'PATCH', body: { rank } }), t('accounts.organisations.rankChanged'))

async function remove(member: OrganisationMember) {
  const ok = await confirm({ title: t('accounts.organisations.remove.title', { name: member.name }), description: t('accounts.organisations.remove.description'), confirmLabel: t('accounts.organisations.remove.confirm'), danger: true })
  if (ok) await change(() => $fetch<Organisation>(`${base()}/members/${member.accountId}`, { method: 'DELETE' }), t('accounts.organisations.remove.done'))
}

const withdraw = (invite: OrganisationInvite) => change(() => $fetch<Organisation>(`${base()}/invites/${invite.id}`, { method: 'DELETE' }), t('accounts.organisations.invites.withdrawn'))
const resend = (invite: OrganisationInvite) => change(() => $fetch<Organisation>(`${base()}/invites`, { method: 'POST', body: { email: invite.email, rank: invite.rank } }), t('accounts.organisations.invites.sent'))

const invite = reactive<{ email: string, rank: OrganisationRank }>({ email: '', rank: 'member' })
async function sendInvite() {
  await change(() => $fetch<Organisation>(`${base()}/invites`, { method: 'POST', body: { email: invite.email, rank: invite.rank } }), t('accounts.organisations.invites.sent'))
  invite.email = ''
}

const renaming = ref(false)
const newName = ref('')
function openRename() {
  newName.value = organisation.value?.name ?? ''
  renaming.value = true
}
async function saveName() {
  renaming.value = false
  await change(() => $fetch<Organisation>(base(), { method: 'PATCH', body: { name: newName.value } }), t('accounts.organisations.renamed'))
}

async function destroy() {
  const name = organisation.value?.name ?? ''
  let kept: OrganisationKept
  try {
    kept = await $fetch<OrganisationKept>(`${base()}/kept`)
  } catch (error) {
    toast.add({ title: t('accounts.organisations.failed'), description: apiErrorMessage(error), color: 'error' })
    return
  }
  const goes = kept.kinds.filter(kind => kind.count > 0).map(kind => `${te(kind.label) ? t(kind.label) : kind.label}: ${kind.count}`)
  const ok = await confirm({
    title: t('accounts.organisations.delete.title', { name }),
    description: [t('accounts.organisations.delete.description'), ...(goes.length ? [t('accounts.organisations.delete.goes', { list: goes.join(', ') })] : [])].join(' '),
    confirmLabel: t('accounts.organisations.delete.confirm'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(base(), { method: 'DELETE' })
    toast.add({ title: t('accounts.organisations.delete.done'), color: 'success' })
    await navigateTo('/organisations')
  } catch (error) {
    toast.add({ title: t('accounts.organisations.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const USelect = resolveComponent('USelect')
const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
const memberColumns = computed<TableColumn<OrganisationMember>[]>(() => [
  {
    accessorKey: 'name',
    header: t('accounts.organisations.columns.member'),
    cell: ({ row }) => [h('span', { class: 'font-medium text-highlighted' }, row.original.name), h('span', { class: 'block text-sm text-muted [overflow-wrap:anywhere]' }, row.original.email ?? '')]
  },
  {
    accessorKey: 'rank',
    header: t('accounts.organisations.columns.membership'),
    cell: ({ row }) => manages.value
      ? h(USelect, {
          'modelValue': row.original.rank,
          'items': rankItems.value,
          'aria-label': t('accounts.organisations.rankOf', { name: row.original.name }),
          'class': 'w-36',
          'onUpdate:modelValue': (rank: OrganisationRank) => setRank(row.original, rank)
        })
      : t(`accounts.organisations.ranks.${row.original.rank}`)
  },
  { accessorKey: 'since', header: t('accounts.organisations.columns.joined'), cell: ({ row }) => h(RelativeTime, { value: row.original.since }), meta: wideOnly },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => manages.value
      ? h(UButton, { 'icon': 'i-lucide-user-minus', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('accounts.organisations.remove.label', { name: row.original.name }), 'onClick': () => remove(row.original) })
      : null
  }
])
const inviteColumns = computed<TableColumn<OrganisationInvite>[]>(() => [
  { accessorKey: 'email', header: t('accounts.organisations.columns.email'), cell: ({ row }) => h('span', { class: '[overflow-wrap:anywhere]' }, row.original.email) },
  { accessorKey: 'rank', header: t('accounts.organisations.columns.membership'), cell: ({ row }) => t(`accounts.organisations.ranks.${row.original.rank}`) },
  {
    accessorKey: 'expiresAt',
    header: t('accounts.organisations.columns.expires'),
    cell: ({ row }) => row.original.expired ? t('accounts.organisations.invites.expired') : h(RelativeTime, { value: row.original.expiresAt })
  },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => manages.value
      ? h('div', { class: 'flex justify-end gap-1' }, [
          h(UButton, { 'icon': 'i-lucide-send', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('accounts.organisations.invites.resend', { email: row.original.email }), 'onClick': () => resend(row.original) }),
          h(UButton, { 'icon': 'i-lucide-x', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('accounts.organisations.invites.withdraw', { email: row.original.email }), 'onClick': () => withdraw(row.original) })
        ])
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="organisation">
    <template #header>
      <AdminTopBar :title="organisation?.name ?? t('accounts.organisations.title')" />
    </template>

    <template #body>
      <AdminPage>
        <ListError v-if="error" :error="error" />
        <template v-else-if="organisation">
          <PageHeader :title="organisation.name" :lead="t('accounts.organisations.notATenant')">
            <template v-if="manages" #actions>
              <UButton
                icon="i-lucide-pencil"
                color="neutral"
                variant="outline"
                :label="t('accounts.organisations.rename')"
                @click="openRename"
              />
              <UButton
                icon="i-lucide-trash-2"
                color="error"
                variant="outline"
                :label="t('accounts.organisations.delete.label')"
                @click="destroy"
              />
            </template>
          </PageHeader>

          <UPageCard :title="t('accounts.organisations.members')" variant="subtle" data-testid="organisation-members">
            <UTable :data="organisation.members" :columns="memberColumns" :get-row-id="(member: OrganisationMember) => member.accountId">
              <template #empty>
                <ListEmpty icon="i-lucide-users" :title="t('accounts.organisations.noMembers')" />
              </template>
            </UTable>
            <ListPager v-model:page="membersPage" :total="organisation.membersTotal" :per-page="100" />
          </UPageCard>

          <UPageCard
            :title="t('accounts.organisations.invites.title')"
            :description="t('accounts.organisations.invites.intro')"
            variant="subtle"
            data-testid="organisation-invites"
          >
            <UTable
              v-if="organisation.invites.length"
              :data="organisation.invites"
              :columns="inviteColumns"
              :get-row-id="(one: OrganisationInvite) => one.id"
            />
            <ListPager
              v-if="organisation.invites.length"
              v-model:page="invitesPage"
              :total="organisation.invitesTotal"
              :per-page="100"
            />
            <form v-if="manages" class="flex flex-col gap-2 sm:flex-row sm:items-end" @submit.prevent="sendInvite">
              <UFormField :label="t('accounts.organisations.columns.email')" class="flex-1">
                <UInput
                  v-model="invite.email"
                  type="email"
                  :maxlength="320"
                  class="w-full"
                  autocomplete="off"
                />
              </UFormField>
              <UFormField :label="t('accounts.organisations.columns.membership')">
                <USelect v-model="invite.rank" :items="rankItems" class="w-36" />
              </UFormField>
              <UButton
                type="submit"
                icon="i-lucide-send"
                :label="t('accounts.organisations.invites.send')"
                :disabled="!invite.email.trim()"
              />
            </form>
          </UPageCard>

          <template v-if="shown">
            <UPageCard
              v-for="panel in organisationPanels"
              :key="`${panel.plugin}/${panel.id}`"
              :title="te(panel.label) ? t(panel.label) : panel.label"
              variant="subtle"
              :data-testid="`organisation-panel-${panel.plugin}-${panel.id}`"
            >
              <ModulePart :part="panel" :attrs="{ organisation: shown }" />
            </UPageCard>
          </template>

          <UModal v-model:open="renaming" :title="t('accounts.organisations.rename')">
            <template #body>
              <form class="flex flex-col gap-3" @submit.prevent="saveName">
                <UFormField :label="t('accounts.organisations.columns.name')">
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
                    @click="renaming = false"
                  />
                  <UButton type="submit" :label="t('common.actions.save')" :disabled="!newName.trim()" />
                </div>
              </form>
            </template>
          </UModal>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
