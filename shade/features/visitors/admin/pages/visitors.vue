<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Paginated } from '../../../../platform/common'
import type { Visitor, VisitorAccountSettingsView } from '../../shared/visitors'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'private.read' })

/**
 * Visitor accounts (decisions 0006, 0010): switching them on (needs email), and the people who signed up. Per
 * visitor an admin can help: send the confirmation email again, send a link to choose a password (which confirms the
 * address once used and ends every session; an admin never confirms an address by hand, decision 0006), correct the
 * name, sign them out everywhere, or delete the account when someone asks (GDPR). Admins also give and take the
 * visitor groups plugins declare (decision 0011, `visitors.groups`). Visitors sign up and in on the site's /account
 * page.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('visitors.title') })

const { data: settings, refresh: refreshSettings } = await useFetch<VisitorAccountSettingsView>('/api/visitors/settings')
const search = ref('')
const page = ref(1)
watch(search, () => {
  page.value = 1
})
const { data: list, error, refresh } = await useFetch<Paginated<Visitor>>('/api/visitors', {
  query: { search, page, perPage: 20 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

async function setEnabled(enabled: boolean) {
  try {
    await $fetch('/api/visitors/settings', { method: 'PUT', body: { enabled } })
    await refreshSettings()
    toast.add({ title: enabled ? t('visitors.switchedOn') : t('visitors.switchedOff'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('visitors.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove(visitor: Visitor) {
  const ok = await confirm({
    title: t('visitors.delete.title', { name: visitor.name }),
    description: t('visitors.delete.description'),
    confirmLabel: t('visitors.delete.confirm'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/visitors/${visitor.id}`, { method: 'DELETE' })
    toast.add({ title: t('visitors.delete.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('visitors.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Runs a helping action and refreshes the list; toasts what happened. */
async function help(run: () => Promise<unknown>, done: string) {
  try {
    await run()
    toast.add({ title: done, color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('visitors.help.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const renaming = ref<Visitor | null>(null)
const newName = ref('')
function rename(visitor: Visitor) {
  renaming.value = visitor
  newName.value = visitor.name
}
async function saveName() {
  const visitor = renaming.value
  if (!visitor || !newName.value.trim()) return
  renaming.value = null
  const name = newName.value.trim()
  await help(async () => {
    await $fetch(`/api/visitors/${visitor.id}`, { method: 'PATCH', body: { name } })
  }, t('visitors.help.renamed'))
}

/** The visitor whose groups are open (decision 0011). */
const grouping = ref<Visitor | null>(null)
const groupsOpen = computed({
  get: () => !!grouping.value,
  set: (open: boolean) => {
    if (!open) grouping.value = null
  }
})

function actionsOf(visitor: Visitor) {
  return [
    ...(can('visitors.groups')
      ? [{ label: t('visitors.groups.menu'), icon: 'i-lucide-users-round', onSelect: () => { grouping.value = visitor } }]
      : []),
    ...(visitor.emailVerified
      ? []
      : [{ label: t('visitors.help.resend'), icon: 'i-lucide-send', onSelect: () => help(async () => { await $fetch(`/api/visitors/${visitor.id}/resend-confirmation`, { method: 'POST' }) }, t('visitors.help.resent')) }]),
    { label: t('visitors.help.passwordLink'), icon: 'i-lucide-key-round', onSelect: () => help(async () => { await $fetch(`/api/visitors/${visitor.id}/password-link`, { method: 'POST' }) }, t('visitors.help.passwordLinkSent')) },
    { label: t('visitors.help.rename'), icon: 'i-lucide-pencil', onSelect: () => rename(visitor) },
    ...(visitor.sessions
      ? [{ label: t('visitors.help.signOut'), icon: 'i-lucide-log-out', onSelect: () => help(async () => { await $fetch(`/api/visitors/${visitor.id}/sign-out`, { method: 'POST' }) }, t('visitors.help.signedOut')) }]
      : []),
    { label: t('visitors.delete.label', { name: visitor.name }), icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => remove(visitor) }
  ]
}

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const UDropdownMenu = resolveComponent('UDropdownMenu')
const columns = computed<TableColumn<Visitor>[]>(() => [
  { accessorKey: 'name', header: t('visitors.columns.name') },
  { accessorKey: 'email', header: t('visitors.columns.email') },
  {
    accessorKey: 'emailVerified',
    header: t('visitors.columns.status'),
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: row.original.emailVerified ? 'success' : 'neutral' }, () => row.original.emailVerified ? t('visitors.confirmed') : t('visitors.unconfirmed'))
  },
  { accessorKey: 'sessions', header: t('visitors.columns.sessions'), cell: ({ row }) => t('visitors.sessions', row.original.sessions) },
  { accessorKey: 'createdAt', header: t('visitors.columns.since'), cell: ({ row }) => timeAgo(row.original.createdAt) },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => can('settings.update') || can('visitors.groups')
      ? h(UDropdownMenu, { items: actionsOf(row.original), content: { align: 'end' } }, () =>
          h(UButton, { 'icon': 'i-lucide-ellipsis-vertical', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('visitors.help.menu', { name: row.original.name }) }))
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="visitors">
    <template #header>
      <UDashboardNavbar :title="t('visitors.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <UPageCard :title="t('visitors.accounts')" :description="t('visitors.intro')" variant="subtle">
          <USwitch
            :model-value="settings?.enabled ?? false"
            :label="t('visitors.on')"
            :disabled="!can('settings.update') || (!settings?.enabled && !settings?.emailReady)"
            @update:model-value="setEnabled($event)"
          />
          <p v-if="!settings?.emailReady" class="text-sm text-muted">
            {{ t('visitors.needsEmail') }}
            <ULink to="/email" class="text-primary underline underline-offset-2">
              {{ t('visitors.setUpEmail') }}
            </ULink>
          </p>
        </UPageCard>

        <section class="flex flex-col gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('visitors.search')"
            :aria-label="t('visitors.search')"
            class="max-w-sm"
          />
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <UTable v-else :data="list.items" :columns="columns">
            <template #empty>
              <ListEmpty icon="i-lucide-users" :title="t('visitors.empty')" />
            </template>
          </UTable>
          <UModal :open="!!renaming" :title="t('visitors.help.rename')" @update:open="(open: boolean) => !open && (renaming = null)">
            <template #body>
              <form class="flex flex-col gap-3" @submit.prevent="saveName">
                <UFormField :label="t('visitors.columns.name')">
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
          <VisitorGroupsModal v-if="grouping" v-model:open="groupsOpen" :visitor="grouping" />
          <ListPager v-model:page="page" :total="list.total" :per-page="list.perPage" />
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
