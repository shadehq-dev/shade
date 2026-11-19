<script setup lang="ts">
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'
import { CreateApiTokenInput, type ApiToken, type CreatedApiToken, type TeamMember } from '../../shared/auth'
import type { Paginated } from '../../../../kernel/common'

/**
 * API tokens: `read` tokens for the site build, `mcp` tokens for AI clients (owned by an AI team member), `data` tokens for
 * other systems, with the collections they may read or write (decision 0017), and `automation` tokens for the admin's
 * own trusted scripts, acting as them with the actions they choose and always expiring (decision 0006 point 12). A new
 * token's value is shown once; revoking stops whatever uses it at once. Each token's recent calls open in a slideover
 * (`TokenRecentCalls`, decision 0006 point 12).
 */

definePageMeta({ can: 'tokens.read' })
const { t } = useI18n()
const nameOf = useActionLabel()
useSeoMeta({ title: () => t('team.tokens.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')

const can = useCan()
const toast = useToast()
const confirm = useConfirm()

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
/** What the signed-in admin may give an automation token: their own actions, without those that stay with people. */
const { data: automationActions } = await useFetch<string[]>('/api/tokens/actions', { default: () => [] })

const createOpen = ref(false)
const state = reactive<Partial<CreateApiTokenInput>>({ name: undefined, kind: 'read', teamMemberId: undefined, expiresAt: null, grants: {}, actions: [] })
const chosenActions = computed({
  get: () => state.actions ?? [],
  set: (actions: string[]) => {
    state.actions = actions
  }
})
/** Collections a data token may be given (pages are not a collection here). */
// The site's pages (entries with an address of their own) are never a data token's (decision 0006).
const grantable = computed(() => useCollections().groups.flatMap(group => group.collections).filter(collection => !collection.linkable))
const accessItems = computed(() => [
  { label: t('team.tokens.access.none'), value: 'none' },
  { label: t('team.tokens.access.read'), value: 'read' },
  { label: t('team.tokens.access.write'), value: 'write' }
])
function setAccess(slug: string, access: string) {
  const others = Object.entries(state.grants ?? {}).filter(([name]) => name !== slug)
  state.grants = Object.fromEntries(access === 'none' ? others : [...others, [slug, access as 'read' | 'write']])
}
/** The raw token, shown once after creation. Cleared when the modal closes. */
const created = ref<CreatedApiToken | null>(null)

/** MCP tokens act as an AI team member; read tokens as anyone with read access. Deactivated team members are not offered. */
const owners = computed(() => teamMembers.value.filter(teamMember => teamMember.active && (state.kind !== 'mcp' || teamMember.role === 'ai')))
const automation = computed(() => state.kind === 'automation')
const expiry = ref<'never' | '30' | '90' | '365'>('never')
// An automation token acts as whoever makes it, and always expires.
watch(() => state.kind, () => {
  if (state.teamMemberId && (automation.value || !owners.value.some(teamMember => teamMember.id === state.teamMemberId))) state.teamMemberId = undefined
  if (automation.value && expiry.value === 'never') expiry.value = '90'
})
const expiries = computed(() => [
  ...(automation.value ? [] : [{ label: t('team.tokens.expiry.never'), value: 'never' }]),
  { label: t('team.tokens.expiry.days', { days: 30 }), value: '30' },
  { label: t('team.tokens.expiry.days', { days: 90 }), value: '90' },
  { label: t('team.tokens.expiry.year'), value: '365' }
])

async function onCreate(event: FormSubmitEvent<CreateApiTokenInput>) {
  const expiresAt = expiry.value === 'never' ? null : new Date(Date.now() + Number(expiry.value) * 86_400_000).toISOString()
  const body = { ...event.data, expiresAt, grants: state.kind === 'data' ? state.grants : {}, actions: automation.value ? state.actions : [] }
  try {
    created.value = await $fetch<CreatedApiToken>('/api/tokens', { method: 'POST', body })
    await refresh()
  } catch (error) {
    toast.add({ title: t('team.tokens.createFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function copyToken() {
  await navigator.clipboard.writeText(created.value!.raw)
  toast.add({ title: t('team.tokens.copied'), color: 'success' })
}

async function revoke(token: ApiToken) {
  const ok = await confirm({
    title: t('team.tokens.revokeTitle', { name: token.name }),
    description: t('team.tokens.revokeDescription'),
    confirmLabel: t('team.tokens.revoke'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/tokens/${token.id}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('team.tokens.revoked', { name: token.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('team.tokens.revokeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

watch(createOpen, (open) => {
  if (open) return
  created.value = null
  Object.assign(state, { name: undefined, kind: 'read', teamMemberId: undefined, expiresAt: null, grants: {}, actions: [] })
  expiry.value = 'never'
})

const kinds = computed(() => [
  { label: t('team.tokens.kinds.build'), value: 'build' },
  { label: t('team.tokens.kinds.read'), value: 'read' },
  { label: t('team.tokens.kinds.mcp'), value: 'mcp' },
  { label: t('team.tokens.kinds.data'), value: 'data' },
  { label: t('team.tokens.kinds.automation'), value: 'automation' }
])

/** Whom a token acts as: a program's token acts as the program (decision 0002 point 14), whoever approved it. */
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
      // An automation token's actions (decision 0006 point 12): how many, each one on hover.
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
      // Its recent calls (decision 0006 point 12), in the slideover.
      h(UButton, { 'label': t('team.tokens.calls.open'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'icon': 'i-lucide-activity', 'onClick': () => showCalls(row.original), 'aria-label': `${t('team.tokens.calls.open')}: ${row.original.name}` }),
      row.original.kind === 'program'
        // Revoked with its program, on the Programs screen (decision 0002 point 14).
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
      <UDashboardNavbar :title="t('team.tokens.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('tokens.manage')"
            :label="t('team.tokens.newToken')"
            icon="i-lucide-plus"
            @click="createOpen = true"
          />
        </template>
      </UDashboardNavbar>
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

      <UModal v-model:open="createOpen" :title="t('team.tokens.createTitle')">
        <template #body>
          <div v-if="created" class="flex flex-col gap-4">
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              :title="t('team.tokens.copyNow')"
              :description="t('team.tokens.notShownAgain')"
            />
            <UInput :model-value="created.raw" readonly class="w-full font-mono">
              <template #trailing>
                <UButton
                  icon="i-lucide-copy"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="t('team.tokens.copy')"
                  :title="t('team.tokens.copy')"
                  @click="copyToken"
                />
              </template>
            </UInput>
            <UButton :label="t('team.tokens.done')" class="w-fit self-end" @click="createOpen = false" />
          </div>

          <UForm
            v-else
            :validate-on="['input', 'change']"
            :schema="CreateApiTokenInput"
            :state="state"
            class="flex flex-col gap-4"
            @submit="onCreate"
          >
            <UFormField
              :label="t('team.fields.name')"
              name="name"
              required
              :help="t('team.tokens.nameHelp')"
            >
              <UInput v-model="state.name" class="w-full" />
            </UFormField>
            <UFormField :label="t('team.tokens.columns.kind')" name="kind" required>
              <USelect
                v-model="state.kind"
                :items="kinds"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField
              v-if="state.kind === 'data'"
              :label="t('team.tokens.collections')"
              name="grants"
              :help="t('team.tokens.collectionsHelp')"
            >
              <div class="flex flex-col gap-2" data-testid="token-grants">
                <div v-for="collection in grantable" :key="collection.slug" class="flex items-center justify-between gap-3">
                  <span class="text-sm">{{ collection.labels.plural }}</span>
                  <USelect
                    :model-value="state.grants?.[collection.slug] ?? 'none'"
                    :items="accessItems"
                    value-key="value"
                    :aria-label="`${collection.labels.plural}: ${t('team.tokens.collections')}`"
                    class="w-40"
                    @update:model-value="setAccess(collection.slug, String($event))"
                  />
                </div>
              </div>
            </UFormField>
            <UFormField
              v-if="automation"
              :label="t('team.tokens.actions')"
              name="actions"
              required
              :help="t('team.tokens.actionsHelp')"
            >
              <ActionPicker v-model="chosenActions" :actions="automationActions" data-testid="token-actions-picker" />
            </UFormField>
            <UFormField v-if="automation" :label="t('team.tokens.actsAs')" name="teamMemberId">
              <p class="text-sm text-muted">
                {{ t('team.tokens.automationActsAs') }}
              </p>
            </UFormField>
            <UFormField
              v-else
              :label="t('team.tokens.actsAs')"
              name="teamMemberId"
              :help="t('team.tokens.actsAsHelp')"
            >
              <USelect
                v-model="state.teamMemberId"
                :items="owners.map(u => ({ label: `${u.name} (${t(`team.roles.${u.role}`)})`, value: u.id }))"
                value-key="value"
                :placeholder="t('team.tokens.me')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('team.tokens.columns.expires')" name="expiresAt" :help="automation ? t('team.tokens.automationExpiry') : undefined">
              <USelect
                v-model="expiry"
                :items="expiries"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                :label="t('common.actions.cancel')"
                @click="createOpen = false"
              />
              <UButton type="submit" :label="t('team.tokens.submit')" />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
