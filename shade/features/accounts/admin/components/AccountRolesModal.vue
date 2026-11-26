<script setup lang="ts">
import type { AccountRoleOption, AccountRoleGrant } from '../../shared/roles'
import type { Account } from '../../shared/accounts'

/**
 * An account's roles (decision 0009): the roles plugins declare, given and taken by admins (`accounts.roles`). A
 * role with a scope is given for one of its rows (a location, a team); a role whose members give roles themselves
 * says so, since giving it raises a security alert. Taking one away counts at once, on the account's next request.
 */
const props = defineProps<{ account: Account }>()
const open = defineModel<boolean>('open', { required: true })

const { t, te } = useI18n()
const toast = useToast()

const { data: options } = await useFetch<AccountRoleOption[]>('/api/accounts/roles', { default: () => [] })
const { data: memberships, refresh, error } = await useFetch<AccountRoleGrant[]>(() => `/api/accounts/${props.account.id}/roles`, { default: () => [] })

const role = ref<string | undefined>(undefined)
const scope = ref<string | undefined>(undefined)
const chosen = computed(() => options.value.find(option => option.role === role.value) ?? null)
watch(role, () => {
  scope.value = undefined
})
// Roles and abilities by the names their plugin gives them, never by their ids (UI review 5c).
const camelOf = (plugin: string) => plugin.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
const textOr = (key: string, fallback: string) => (te(key) ? t(key) : fallback)
/** "Appointments: Host": the plugin's title and its own name for the role (`<camelName>.accountRoles.<role>`), or words. */
function roleLabel(id: string): string {
  const [plugin = '', role = ''] = id.split(':')
  return `${textOr(`${camelOf(plugin)}.plugin.title`, actionWords(plugin))}: ${textOr(`${camelOf(plugin)}.accountRoles.${role}`, actionWords(role))}`
}
/** "View bookings": what a role lets its members do, in the plugin's own words (`<camelName>.abilities.<rest>`), or words. */
function abilityLabel(id: string): string {
  const [plugin = '', ...rest] = id.split('.')
  return textOr(`${camelOf(plugin)}.abilities.${rest.join('.')}`, actionWords(rest.join('.')))
}
const roleItems = computed(() => options.value.map(option => ({ label: roleLabel(option.role), value: option.role })))
const scopeItems = computed(() => (chosen.value?.scopes ?? []).map(row => ({ label: row.label, value: row.id })))
const canSubmit = computed(() => !!chosen.value && (!chosen.value.scope || !!scope.value))

async function give() {
  if (!chosen.value) return
  try {
    memberships.value = await $fetch<AccountRoleGrant[]>(`/api/accounts/${props.account.id}/roles`, { method: 'POST', body: { role: chosen.value.role, scope: chosen.value.scope ? scope.value : null } })
    toast.add({ title: t('accounts.roles.given'), color: 'success' })
    role.value = undefined
  } catch (failure) {
    toast.add({ title: t('accounts.roles.failed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

async function take(membership: AccountRoleGrant) {
  try {
    memberships.value = await $fetch<AccountRoleGrant[]>(`/api/accounts/${props.account.id}/roles/${membership.id}`, { method: 'DELETE' })
    toast.add({ title: t('accounts.roles.taken'), color: 'success' })
  } catch (failure) {
    toast.add({ title: t('accounts.roles.failed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

const givenBy = (membership: AccountRoleGrant) => membership.givenBy
  ? t(membership.givenBy.kind === 'admin' ? 'accounts.roles.byAdmin' : 'accounts.roles.byAccount', { name: membership.givenBy.name ?? '?' })
  : t('accounts.roles.byNobody')
</script>

<template>
  <UModal v-model:open="open" :title="t('accounts.roles.title', { name: account.name })" :description="t('accounts.roles.intro')">
    <template #body>
      <div class="flex flex-col gap-4" data-testid="account-roles">
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <p v-else-if="!memberships.length" class="text-sm text-muted">
          {{ t('accounts.roles.none') }}
        </p>
        <ul v-else class="flex flex-col gap-2">
          <li
            v-for="membership in memberships"
            :key="membership.id"
            class="flex items-center justify-between gap-2"
            :data-testid="`account-role-${membership.role}`"
          >
            <div class="min-w-0">
              <p class="font-medium">
                <span :title="t('accounts.roles.id', { id: membership.role })">{{ roleLabel(membership.role) }}</span>
                <span v-if="membership.scope"> · {{ membership.scopeLabel ?? membership.scope }}</span>
                <UBadge
                  v-if="!membership.known"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  class="ml-1"
                  :label="t('accounts.roles.unknown')"
                />
                <UBadge
                  v-else-if="membership.outdated"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="ml-1"
                  :label="t('accounts.roles.outdated')"
                  :data-testid="`account-role-outdated-${membership.id}`"
                />
              </p>
              <p class="text-xs text-muted">
                {{ givenBy(membership) }} · <RelativeTime :value="membership.createdAt" />
              </p>
            </div>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-lucide-x"
              :aria-label="t('accounts.roles.take', { role: roleLabel(membership.role) })"
              :title="t('accounts.roles.take', { role: roleLabel(membership.role) })"
              @click="take(membership)"
            />
          </li>
        </ul>

        <form v-if="options.length" class="flex flex-col gap-3 border-t border-default pt-4" @submit.prevent="give">
          <UFormField :label="t('accounts.roles.role')">
            <USelect
              v-model="role"
              :items="roleItems"
              :placeholder="t('accounts.roles.choose')"
              class="w-full"
              data-testid="account-role-select"
            />
          </UFormField>
          <template v-if="chosen">
            <p class="text-xs text-muted">
              {{ chosen.abilities.length ? t('accounts.roles.abilities', { abilities: chosen.abilities.map(abilityLabel).join(', ') }) : t('accounts.roles.noAbilities') }}
            </p>
            <UAlert
              v-if="chosen.gives.length"
              color="warning"
              variant="subtle"
              icon="i-lucide-shield-alert"
              :description="t('accounts.roles.gives', { roles: chosen.gives.map(roleLabel).join(', ') })"
            />
            <UFormField v-if="chosen.scope" :label="t('accounts.roles.scope', { scope: chosen.scope })">
              <USelect
                v-model="scope"
                :items="scopeItems"
                :placeholder="t('accounts.roles.chooseScope')"
                class="w-full"
                data-testid="account-role-scope"
              />
            </UFormField>
          </template>
          <p v-if="!account.emailVerified" class="text-xs text-muted">
            {{ t('accounts.roles.needsConfirmed') }}
          </p>
          <div class="flex justify-end">
            <UButton type="submit" :label="t('accounts.roles.give')" :disabled="!canSubmit || !account.emailVerified" />
          </div>
        </form>
        <p v-else class="text-sm text-muted">
          {{ t('accounts.roles.noPlugins') }}
        </p>
      </div>
    </template>
  </UModal>
</template>
