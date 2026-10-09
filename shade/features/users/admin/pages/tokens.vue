<script setup lang="ts">
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'
import { CreateApiTokenInput, type ApiToken, type CreatedApiToken, type User } from '../../shared/auth'

const { t } = useI18n()
useSeoMeta({ title: () => t('users.tokens.title') })

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')

const can = useCan()

// TODO(06-mcp): useFetch<ApiToken[]>('/api/tokens'); users for the owner select from GET /api/users.
const tokens = ref<ApiToken[]>([])
const users = ref<User[]>([])

const createOpen = ref(false)
const state = reactive<Partial<CreateApiTokenInput>>({ name: undefined, scope: 'read', userId: undefined, expiresAt: null })
/** The raw token, shown once after creation. Cleared when the modal closes. */
const created = ref<CreatedApiToken | null>(null)

async function onCreate(_event: FormSubmitEvent<CreateApiTokenInput>) {
  // TODO(06-mcp): POST /api/tokens → created.value = result; refresh list. `mcp` scope: owner must be an ai user
  // (restrict the owner select to ai users when scope is mcp; the server enforces it).
}

function copyToken() {
  // TODO(06-mcp): navigator.clipboard.writeText(created.value!.raw) + toast.
}

async function revoke(_token: ApiToken) {
  // TODO(06-mcp): confirm ("sites/AI clients using it stop working immediately"), DELETE /api/tokens/:id, refresh.
}

watch(createOpen, (open) => {
  if (!open) created.value = null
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
  // TODO(06-mcp): owner name (join with users), relative times
  { accessorKey: 'lastUsedAt', header: t('users.tokens.columns.lastUsed'), cell: ({ row }) => row.original.lastUsedAt ?? t('users.tokens.never') },
  { accessorKey: 'expiresAt', header: t('users.tokens.columns.expires'), cell: ({ row }) => row.original.expiresAt ?? t('users.tokens.never') },
  {
    id: 'actions',
    cell: ({ row }) => can('tokens.manage')
      ? h('div', { class: 'text-right' }, h(UButton, { label: t('users.tokens.revoke'), color: 'error', variant: 'ghost', size: 'sm', onClick: () => revoke(row.original) }))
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
      <UTable :data="tokens" :columns="columns" />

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
                :items="users.map(u => ({ label: `${u.name} (${u.role})`, value: u.id }))"
                value-key="value"
                :placeholder="t('users.tokens.me')"
                class="w-full"
              />
            </UFormField>
            <!-- TODO(06-mcp): expiry select (never, 30 days, 90 days, 1 year) → expiresAt -->
            <UButton type="submit" :label="t('users.tokens.submit')" class="w-fit self-end" />
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
