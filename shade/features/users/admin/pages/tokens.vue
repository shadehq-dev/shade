<script setup lang="ts">
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'
import { CreateApiTokenInput, type ApiToken, type CreatedApiToken, type User } from '../../shared/auth'
import type { Paginated } from '../../../../platform/common'

/**
 * API tokens: `read` tokens for the site build, `mcp` tokens for AI clients (owned by an AI user), `data` tokens for
 * other systems, with the collections they may read or write (decision 0041). A new token's value is shown once;
 * revoking stops whatever uses it at once.
 */

definePageMeta({ can: 'tokens.read' })
const { t } = useI18n()
useSeoMeta({ title: () => t('users.tokens.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')

const can = useCan()
const toast = useToast()
const confirm = useConfirm()

const { data: tokens, error, refresh } = await useFetch<ApiToken[]>('/api/tokens', { default: () => [] })
/** Every user, page by page (the API pages by 100), for the owner names and the **Acts as** list. */
const { data: users } = await useAsyncData('token-users', async () => {
  const all: User[] = []
  for (let page = 1; ; page++) {
    const result = await $fetch<Paginated<User>>('/api/users', { query: { page, perPage: 100 } })
    all.push(...result.items)
    if (all.length >= result.total || !result.items.length) return all
  }
}, { default: () => [] })
const ownerOf = (id: string) => users.value.find(user => user.id === id)

const createOpen = ref(false)
const state = reactive<Partial<CreateApiTokenInput>>({ name: undefined, scope: 'read', userId: undefined, expiresAt: null, grants: {} })
/** Collections a data token may be given (pages are not a collection here). */
// The site's pages (entries with an address of their own) are never a data token's (decision 0041).
const grantable = computed(() => useCollections().groups.flatMap(group => group.collections).filter(collection => !collection.linkable))
const accessItems = computed(() => [
  { label: t('users.tokens.access.none'), value: 'none' },
  { label: t('users.tokens.access.read'), value: 'read' },
  { label: t('users.tokens.access.write'), value: 'write' }
])
function setAccess(slug: string, access: string) {
  const others = Object.entries(state.grants ?? {}).filter(([name]) => name !== slug)
  state.grants = Object.fromEntries(access === 'none' ? others : [...others, [slug, access as 'read' | 'write']])
}
/** The raw token, shown once after creation. Cleared when the modal closes. */
const created = ref<CreatedApiToken | null>(null)

/** MCP tokens act as an AI user; read tokens as anyone with read access. Deactivated users are not offered. */
const owners = computed(() => users.value.filter(user => user.active && (state.scope !== 'mcp' || user.role === 'ai')))
watch(() => state.scope, () => {
  if (state.userId && !owners.value.some(user => user.id === state.userId)) state.userId = undefined
})

const expiry = ref<'never' | '30' | '90' | '365'>('never')
const expiries = computed(() => [
  { label: t('users.tokens.expiry.never'), value: 'never' },
  { label: t('users.tokens.expiry.days', { days: 30 }), value: '30' },
  { label: t('users.tokens.expiry.days', { days: 90 }), value: '90' },
  { label: t('users.tokens.expiry.year'), value: '365' }
])

async function onCreate(event: FormSubmitEvent<CreateApiTokenInput>) {
  const expiresAt = expiry.value === 'never' ? null : new Date(Date.now() + Number(expiry.value) * 86_400_000).toISOString()
  try {
    created.value = await $fetch<CreatedApiToken>('/api/tokens', { method: 'POST', body: { ...event.data, expiresAt, grants: state.scope === 'data' ? state.grants : {} } })
    await refresh()
  } catch (error) {
    toast.add({ title: t('users.tokens.createFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function copyToken() {
  await navigator.clipboard.writeText(created.value!.raw)
  toast.add({ title: t('users.tokens.copied'), color: 'success' })
}

async function revoke(token: ApiToken) {
  const ok = await confirm({
    title: t('users.tokens.revokeTitle', { name: token.name }),
    description: t('users.tokens.revokeDescription'),
    confirmLabel: t('users.tokens.revoke'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/tokens/${token.id}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('users.tokens.revoked', { name: token.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('users.tokens.revokeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

watch(createOpen, (open) => {
  if (open) return
  created.value = null
  Object.assign(state, { name: undefined, scope: 'read', userId: undefined, expiresAt: null, grants: {} })
  expiry.value = 'never'
})

const scopes = computed(() => [
  { label: t('users.tokens.scopes.build'), value: 'build' },
  { label: t('users.tokens.scopes.read'), value: 'read' },
  { label: t('users.tokens.scopes.mcp'), value: 'mcp' },
  { label: t('users.tokens.scopes.data'), value: 'data' }
])

const columns = computed<TableColumn<ApiToken>[]>(() => [
  { accessorKey: 'name', header: t('users.fields.name') },
  {
    accessorKey: 'scope',
    header: t('users.tokens.columns.scope'),
    cell: ({ row }) => {
      const grants = Object.entries(row.original.grants ?? {})
      const badge = h(UBadge, { variant: 'subtle', color: row.original.scope === 'mcp' ? 'info' : row.original.scope === 'data' ? 'primary' : row.original.scope === 'build' ? 'success' : 'neutral' }, () => t(`users.tokens.scopeNames.${row.original.scope}`))
      return grants.length ? h('div', { class: 'flex flex-col gap-1' }, [badge, h('span', { class: 'text-xs text-muted' }, grants.map(([slug, access]) => `${useCollections().bySlug.get(slug)?.labels.plural ?? slug}: ${t(`users.tokens.access.${access}`)}`).join(', '))]) : badge
    }
  },
  { accessorKey: 'prefix', header: t('users.tokens.columns.token'), cell: ({ row }) => h('code', { class: 'text-muted' }, `${row.original.prefix}…`) },
  {
    accessorKey: 'userId',
    header: t('users.tokens.actsAs'),
    cell: ({ row }) => {
      const owner = ownerOf(row.original.userId)
      // A deactivated user's tokens are refused: say so where the token is listed.
      return h('div', { class: 'flex items-center gap-2' }, [
        h('span', owner?.name ?? '—'),
        owner && !owner.active ? h(UBadge, { color: 'warning', variant: 'subtle' }, () => t('users.tokens.userInactive')) : null
      ])
    }
  },
  { accessorKey: 'lastUsedAt', header: t('users.tokens.columns.lastUsed'), cell: ({ row }) => row.original.lastUsedAt ? timeAgo(row.original.lastUsedAt) : t('users.tokens.never') },
  {
    accessorKey: 'expiresAt',
    header: t('users.tokens.columns.expires'),
    cell: ({ row }) => {
      const at = row.original.expiresAt
      if (!at) return t('users.tokens.never')
      return h('div', { class: 'flex items-center gap-2' }, [
        h('span', formatDate(at, 'date')),
        new Date(at).getTime() < Date.now() ? h(UBadge, { color: 'error', variant: 'subtle' }, () => t('users.tokens.expired')) : null
      ])
    }
  },
  {
    id: 'actions',
    cell: ({ row }) => can('tokens.manage')
      ? h('div', { class: 'text-right' }, h(UButton, { 'label': t('users.tokens.revoke'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'onClick': () => revoke(row.original), 'aria-label': `${t('users.tokens.revoke')}: ${row.original.name}` }))
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="tokens">
    <template #header>
      <UDashboardNavbar :title="t('users.tokens.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('tokens.manage')"
            :label="t('users.tokens.newToken')"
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
        :description="t('users.tokens.info')"
      />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable v-else :data="tokens" :columns="columns">
        <template #empty>
          <ListEmpty icon="i-lucide-key-round" :title="t('users.tokens.empty')" />
        </template>
      </UTable>

      <UModal v-model:open="createOpen" :title="t('users.tokens.createTitle')">
        <template #body>
          <div v-if="created" class="flex flex-col gap-4">
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              :title="t('users.tokens.copyNow')"
              :description="t('users.tokens.notShownAgain')"
            />
            <UInput :model-value="created.raw" readonly class="w-full font-mono">
              <template #trailing>
                <UButton
                  icon="i-lucide-copy"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="t('users.tokens.copy')"
                  @click="copyToken"
                />
              </template>
            </UInput>
            <UButton :label="t('users.tokens.done')" class="w-fit self-end" @click="createOpen = false" />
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
              :label="t('users.fields.name')"
              name="name"
              required
              :help="t('users.tokens.nameHelp')"
            >
              <UInput v-model="state.name" class="w-full" />
            </UFormField>
            <UFormField :label="t('users.tokens.columns.scope')" name="scope" required>
              <USelect
                v-model="state.scope"
                :items="scopes"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField
              v-if="state.scope === 'data'"
              :label="t('users.tokens.collections')"
              name="grants"
              :help="t('users.tokens.collectionsHelp')"
            >
              <div class="flex flex-col gap-2" data-testid="token-grants">
                <div v-for="collection in grantable" :key="collection.slug" class="flex items-center justify-between gap-3">
                  <span class="text-sm">{{ collection.labels.plural }}</span>
                  <USelect
                    :model-value="state.grants?.[collection.slug] ?? 'none'"
                    :items="accessItems"
                    value-key="value"
                    :aria-label="`${collection.labels.plural}: ${t('users.tokens.collections')}`"
                    class="w-40"
                    @update:model-value="setAccess(collection.slug, String($event))"
                  />
                </div>
              </div>
            </UFormField>
            <UFormField :label="t('users.tokens.actsAs')" name="userId" :help="t('users.tokens.actsAsHelp')">
              <USelect
                v-model="state.userId"
                :items="owners.map(u => ({ label: `${u.name} (${t(`users.roles.${u.role}`)})`, value: u.id }))"
                value-key="value"
                :placeholder="t('users.tokens.me')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('users.tokens.columns.expires')" name="expiresAt">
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
              <UButton type="submit" :label="t('users.tokens.submit')" />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
