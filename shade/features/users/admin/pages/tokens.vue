<script setup lang="ts">
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'
import { CreateApiTokenInput, type ApiToken, type CreatedApiToken, type User } from '../../shared/auth'

useSeoMeta({ title: 'API tokens' })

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

const columns: TableColumn<ApiToken>[] = [
  { accessorKey: 'name', header: 'Name' },
  {
    accessorKey: 'scope',
    header: 'Scope',
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: row.original.scope === 'mcp' ? 'info' : 'neutral' }, () => row.original.scope)
  },
  { accessorKey: 'prefix', header: 'Token', cell: ({ row }) => h('code', { class: 'text-muted' }, `${row.original.prefix}…`) },
  // TODO(06-mcp): owner name (join with users), relative times
  { accessorKey: 'lastUsedAt', header: 'Last used', cell: ({ row }) => row.original.lastUsedAt ?? 'Never' },
  { accessorKey: 'expiresAt', header: 'Expires', cell: ({ row }) => row.original.expiresAt ?? 'Never' },
  {
    id: 'actions',
    cell: ({ row }) => can('tokens.manage')
      ? h('div', { class: 'text-right' }, h(UButton, { label: 'Revoke', color: 'error', variant: 'ghost', size: 'sm', onClick: () => revoke(row.original) }))
      : null
  }
]
</script>

<template>
  <UDashboardPanel id="tokens">
    <template #header>
      <UDashboardNavbar title="API tokens">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('tokens.manage')"
            label="New token"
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
        description="Read tokens let the website build fetch published content. MCP tokens connect an AI assistant as an AI user: it can read and edit drafts, never publish or delete."
      />
      <UTable :data="tokens" :columns="columns" />

      <UModal v-model:open="createOpen" title="New API token">
        <template #body>
          <div v-if="created" class="flex flex-col gap-4">
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              title="Copy this token now"
              description="It will not be shown again."
            />
            <UInput :model-value="created.raw" readonly class="w-full font-mono">
              <template #trailing>
                <UButton
                  icon="i-lucide-copy"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  aria-label="Copy"
                  @click="copyToken"
                />
              </template>
            </UInput>
            <UButton label="Done" class="w-fit self-end" @click="createOpen = false" />
          </div>

          <UForm
            v-else
            :schema="CreateApiTokenInput"
            :state="state"
            class="flex flex-col gap-4"
            @submit="onCreate"
          >
            <UFormField
              label="Name"
              name="name"
              required
              help="Where it is used, e.g. “Website build” or “Claude Desktop – Anna”."
            >
              <UInput v-model="state.name" class="w-full" />
            </UFormField>
            <UFormField label="Scope" name="scope" required>
              <USelect
                v-model="state.scope"
                :items="[{ label: 'Read (website build)', value: 'read' }, { label: 'MCP (AI assistant)', value: 'mcp' }]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField label="Acts as user" name="userId" help="MCP tokens must belong to an AI user.">
              <USelect
                v-model="state.userId"
                :items="users.map(u => ({ label: `${u.name} (${u.role})`, value: u.id }))"
                value-key="value"
                placeholder="Me"
                class="w-full"
              />
            </UFormField>
            <!-- TODO(06-mcp): expiry select (never, 30 days, 90 days, 1 year) → expiresAt -->
            <UButton type="submit" label="Create token" class="w-fit self-end" />
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
