<script setup lang="ts">
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'
import { CreateApiTokenInput, type ApiToken, type CreatedApiToken, type User } from '../../shared/auth'
import type { Paginated } from '../../../../platform/common'

/**
 * API tokens: `read` tokens for the site build, `mcp` tokens for AI clients (owned by an AI user). A new token's
 * value is shown once; revoking stops whatever uses it at once.
 */

definePageMeta({ can: 'tokens.read' })
const { t } = useI18n()
useSeoMeta({ title: () => t('users.tokens.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')

const can = useCan()
const toast = useToast()
const confirm = useConfirm()

const { data: tokens, refresh } = await useFetch<ApiToken[]>('/api/tokens', { default: () => [] })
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
const state = reactive<Partial<CreateApiTokenInput>>({ name: undefined, scope: 'read', userId: undefined, expiresAt: null })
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
    created.value = await $fetch<CreatedApiToken>('/api/tokens', { method: 'POST', body: { ...event.data, expiresAt } })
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
  } catch (error) {
    toast.add({ title: t('users.tokens.revokeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

watch(createOpen, (open) => {
  if (open) return
  created.value = null
  Object.assign(state, { name: undefined, scope: 'read', userId: undefined, expiresAt: null })
  expiry.value = 'never'
})

const scopes = computed(() => [
  { label: t('users.tokens.scopes.read'), value: 'read' },
  { label: t('users.tokens.scopes.mcp'), value: 'mcp' }
])

const columns = computed<TableColumn<ApiToken>[]>(() => [
  { accessorKey: 'name', header: t('users.fields.name') },
  {
    accessorKey: 'scope',
    header: t('users.tokens.columns.scope'),
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: row.original.scope === 'mcp' ? 'info' : 'neutral' }, () => row.original.scope)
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
        h('span', new Date(at).toLocaleDateString()),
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
      <UTable :data="tokens" :columns="columns" :empty="t('users.tokens.empty')" />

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
            <UFormField :label="t('users.tokens.actsAs')" name="userId" :help="t('users.tokens.actsAsHelp')">
              <USelect
                v-model="state.userId"
                :items="owners.map(u => ({ label: `${u.name} (${u.role})`, value: u.id }))"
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
            <UButton type="submit" :label="t('users.tokens.submit')" class="w-fit self-end" />
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
