<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { ApiToken, TeamMember } from '../../../shared/auth.ts'
import type { Paginated } from '../../../../../../kernel/common.ts'

/**
 * API tokens: `read` tokens for the site build, `mcp` tokens for AI clients (owned by an AI team member), `data` tokens for
 * other systems, with the collections they may read or write (decision 0016), and `automation` tokens for the admin's
 * own trusted scripts, acting as them with the actions they choose and always expiring (decision 0010 point 14). A new
 * token's value is shown once; revoking stops whatever uses it at once. Each token's recent calls open in a slideover
 * (`TokenRecentCalls`, decision 0010 point 14).
 */

definePageMeta({ can: 'tokens.read' })
const { t } = useI18n()
const nameOf = useActionLabel()
useSeoMeta({ title: () => t('team.tokens.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')

const can = useCan()

const { data: tokens, error, refresh } = await useFetch<ApiToken[]>('/api/tokens', { default: () => [] })
/** Every team member, page by page (the API pages by 100), for the owner names and the **Acts as** list. */
const { data: teamMembers } = await useAsyncData('token-team-members', async () => {
  const all: TeamMember[] = []
  for (let page = 1; ; page++) {
    const result = await $fetch<Paginated<TeamMember>>('/api/team', { query: { page, perPage: 100 } })
    all.push(...result.items)
    if (all.length >= result.total || !result.items.length) return all
  }
}, { default: () => [] })
const ownerOf = (id: string) => teamMembers.value.find(teamMember => teamMember.id === id)

const { run: revoke } = useConfirmedAction<ApiToken>({
  confirm: token => ({
    title: t('team.tokens.revokeTitle', { name: token.name }),
    description: t('team.tokens.revokeDescription'),
    confirmLabel: t('team.tokens.revoke'),
    danger: true
  }),
  request: async (token) => {
    await $fetch(`/api/tokens/${token.id}`, { method: 'DELETE' })
  },
  done: token => t('team.tokens.revoked', { name: token.name }),
  failed: () => t('team.tokens.revokeFailed'),
  refresh
})

/** Whom a token acts as: a program's token acts as the program (decision 0006 point 2), whoever approved it. */
function actsAs(token: ApiToken) {
  if (token.kind === 'program') return h('span', t('team.tokens.actsAsProgram', { name: token.name }))
  const owner = ownerOf(token.teamMemberId)
  // A deactivated team member's tokens are refused: say so where the token is listed.
  return h('div', { class: 'flex items-center gap-2' }, [
    h('span', owner?.name ?? '—'),
    owner && !owner.active ? h(UBadge, { color: 'warning', variant: 'subtle' }, () => t('team.tokens.userInactive')) : null
  ])
}
const lastUsed = (token: ApiToken) => token.lastUsedAt ? h(RelativeTime, { value: token.lastUsedAt }) : t('team.tokens.never')
function expires(token: ApiToken) {
  const at = token.expiresAt
  if (!at) return t('team.tokens.never')
  return h('div', { class: 'flex items-center gap-2' }, [
    h('span', formatDate(at, 'date')),
    new Date(at).getTime() < Date.now() ? h(UBadge, { color: 'error', variant: 'subtle' }, () => t('team.tokens.expired')) : null
  ])
}
const columns = computed<TableColumn<ApiToken>[]>(() => [
  // On a phone the name and kind stay: whom it acts as, when it was last used and when it expires go under the name.
  {
    accessorKey: 'name',
    header: t('team.fields.name'),
    cell: ({ row }) => [row.original.name, usePhone().value
      ? h('div', { class: 'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted' }, [
          actsAs(row.original),
          h('span', [`${t('team.tokens.columns.lastUsed')}: `, lastUsed(row.original)]),
          h('span', { class: 'flex items-center gap-1' }, [`${t('team.tokens.columns.expires')}: `, expires(row.original)])
        ])
      : null],
    meta: { class: { td: 'whitespace-normal sm:whitespace-nowrap' } }
  },
  {
    accessorKey: 'kind',
    header: t('team.tokens.columns.kind'),
    cell: ({ row }) => {
      const grants = Object.entries(row.original.grants ?? {})
      const badge = h(UBadge, { variant: 'subtle', color: row.original.kind === 'mcp' ? 'info' : row.original.kind === 'data' ? 'primary' : row.original.kind === 'build' ? 'success' : row.original.kind === 'automation' ? 'warning' : 'neutral' }, () => t(`team.tokens.kindNames.${row.original.kind}`))
      // An automation token's actions (decision 0010 point 14): how many, each one on hover.
      if (row.original.kind === 'automation') {
        const actions = row.original.actions ?? []
        return h('div', { class: 'flex flex-col gap-1' }, [badge, h('span', { 'class': 'text-xs text-muted', 'title': actions.map(action => nameOf(action).label).join(', '), 'data-testid': 'token-actions' }, t('team.tokens.actionCount', actions.length))])
      }
      return grants.length ? h('div', { class: 'flex flex-col gap-1' }, [badge, h('span', { class: 'text-xs text-muted' }, grants.map(([slug, access]) => `${useCollections().bySlug.get(slug)?.labels.plural ?? slug}: ${t(`team.tokens.access.${access}`)}`).join(', '))]) : badge
    }
  },
  { accessorKey: 'prefix', header: t('team.tokens.columns.token'), cell: ({ row }) => h('code', { class: 'text-muted' }, `${row.original.prefix}…`), meta: wideOnly },
  {
    accessorKey: 'teamMemberId',
    header: t('team.tokens.actsAs'),
    cell: ({ row }) => actsAs(row.original),
    meta: wideOnly
  },
  { accessorKey: 'lastUsedAt', header: t('team.tokens.columns.lastUsed'), cell: ({ row }) => lastUsed(row.original), meta: wideOnly },
  {
    accessorKey: 'expiresAt',
    header: t('team.tokens.columns.expires'),
    cell: ({ row }) => expires(row.original),
    meta: wideOnly
  },
  {
    id: 'actions',
    cell: ({ row }) => h('div', { class: 'flex justify-end gap-1' }, [
      // Its recent calls (decision 0010 point 14), in the slideover.
      h(UButton, { 'label': t('team.tokens.calls.open'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'icon': 'i-lucide-activity', 'onClick': () => showCalls(row.original), 'aria-label': `${t('team.tokens.calls.open')}: ${row.original.name}` }),
      row.original.kind === 'program'
        // Revoked with its program, on the Programs screen (decision 0006 point 2).
        ? h(UButton, { label: t('team.tokens.revokeOnPrograms'), color: 'neutral', variant: 'ghost', size: 'sm', to: '/services' })
        : can('tokens.manage')
          ? h(UButton, { 'label': t('team.tokens.revoke'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'onClick': () => revoke(row.original), 'aria-label': `${t('team.tokens.revoke')}: ${row.original.name}` })
          : null
    ])
  }
])

/** The token whose recent calls the slideover shows. */
const callsOf = ref<ApiToken | null>(null)
const callsOpen = ref(false)
function showCalls(token: ApiToken) {
  callsOf.value = token
  callsOpen.value = true
}
</script>

<template>
  <UDashboardPanel id="tokens">
    <template #header>
      <AdminTopBar :title="t('team.tokens.title')">
        <template #right>
          <UButton
            v-if="can('tokens.manage')"
            :label="t('team.tokens.newToken')"
            icon="i-lucide-plus"
            to="/tokens/new"
          />
        </template>
      </AdminTopBar>
    </template>

    <template #body>
      <UAlert
        icon="i-lucide-info"
        color="neutral"
        variant="subtle"
        :description="`${t('team.tokens.info')} ${t('team.tokens.automationInfo')}`"
      />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable v-else :data="tokens" :columns="columns">
        <template #empty>
          <ListEmpty icon="i-lucide-key-round" :title="t('team.tokens.empty')" />
        </template>
      </UTable>

      <USlideover
        v-model:open="callsOpen"
        :title="callsOf ? t('team.tokens.calls.title', { name: callsOf.name }) : ''"
        :ui="{ content: 'sm:max-w-2xl' }"
      >
        <template #body>
          <TokenRecentCalls v-if="callsOf" :key="callsOf.id" :token="callsOf" />
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>
