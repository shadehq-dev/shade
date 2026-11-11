<script setup lang="ts">
import type { UserRoleOption, UserMembership } from '../../shared/roles'
import type { User } from '../../shared/users'

/**
 * A user's roles (decision 0011): the roles plugins declare, given and taken by admins (`users.roles`). A
 * role with a scope is given for one of its rows (a location, a team); a role whose members give roles themselves
 * says so, since giving it raises a security alert. Taking one away counts at once, on the user's next request.
 */
const props = defineProps<{ user: User }>()
const open = defineModel<boolean>('open', { required: true })

const { t, te } = useI18n()
const toast = useToast()

const { data: options } = await useFetch<UserRoleOption[]>('/api/users/roles', { default: () => [] })
const { data: memberships, refresh, error } = await useFetch<UserMembership[]>(() => `/api/users/${props.user.id}/roles`, { default: () => [] })

const role = ref<string | undefined>(undefined)
const scope = ref<string | undefined>(undefined)
const chosen = computed(() => options.value.find(option => option.role === role.value) ?? null)
watch(role, () => {
  scope.value = undefined
})
// Roles and abilities by the names their plugin gives them, never by their ids (UI review 5c).
const camelOf = (plugin: string) => plugin.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
const textOr = (key: string, fallback: string) => (te(key) ? t(key) : fallback)
/** "Appointments: Staff": the plugin's title and its own name for the role (`<camelName>.userRoles.<role>`), or words. */
function roleLabel(id: string): string {
  const [plugin = '', role = ''] = id.split(':')
  return `${textOr(`${camelOf(plugin)}.plugin.title`, actionWords(plugin))}: ${textOr(`${camelOf(plugin)}.userRoles.${role}`, actionWords(role))}`
}
/** "View bookings": what a role lets its members do, in the plugin's own words (`<camelName>.abilities.<rest>`), or words. */
function abilityLabel(id: string): string {
  const [plugin = '', ...rest] = id.split('.')
  return textOr(`${camelOf(plugin)}.abilities.${rest.join('.')}`, actionWords(rest.join('.')))
}
const roleItems = computed(() => options.value.map(option => ({ label: roleLabel(option.role), value: option.role })))
const scopeItems = computed(() => (chosen.value?.scopes ?? []).map(row => ({ label: row.label, value: row.id })))
const canGive = computed(() => !!chosen.value && (!chosen.value.scope || !!scope.value))

async function give() {
  if (!chosen.value) return
  try {
    memberships.value = await $fetch<UserMembership[]>(`/api/users/${props.user.id}/roles`, { method: 'POST', body: { role: chosen.value.role, scope: chosen.value.scope ? scope.value : null } })
    toast.add({ title: t('users.roles.given'), color: 'success' })
    role.value = undefined
  } catch (failure) {
    toast.add({ title: t('users.roles.failed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

async function take(membership: UserMembership) {
  try {
    memberships.value = await $fetch<UserMembership[]>(`/api/users/${props.user.id}/roles/${membership.id}`, { method: 'DELETE' })
    toast.add({ title: t('users.roles.taken'), color: 'success' })
  } catch (failure) {
    toast.add({ title: t('users.roles.failed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

const givenBy = (membership: UserMembership) => membership.givenBy
  ? t(membership.givenBy.kind === 'admin' ? 'users.roles.byAdmin' : 'users.roles.byUser', { name: membership.givenBy.name ?? '?' })
  : t('users.roles.byNobody')
</script>

<template>
  <UModal v-model:open="open" :title="t('users.roles.title', { name: user.name })" :description="t('users.roles.intro')">
    <template #body>
      <div class="flex flex-col gap-4" data-testid="user-roles">
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <p v-else-if="!memberships.length" class="text-sm text-muted">
          {{ t('users.roles.none') }}
        </p>
        <ul v-else class="flex flex-col gap-2">
          <li
            v-for="membership in memberships"
            :key="membership.id"
            class="flex items-center justify-between gap-2"
            :data-testid="`user-role-${membership.role}`"
          >
            <div class="min-w-0">
              <p class="font-medium">
                <span :title="t('users.roles.id', { id: membership.role })">{{ roleLabel(membership.role) }}</span>
                <span v-if="membership.scope"> · {{ membership.scopeLabel ?? membership.scope }}</span>
                <UBadge
                  v-if="!membership.known"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  class="ml-1"
                  :label="t('users.roles.unknown')"
                />
                <UBadge
                  v-else-if="membership.outdated"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="ml-1"
                  :label="t('users.roles.outdated')"
                  :data-testid="`user-role-outdated-${membership.id}`"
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
              :aria-label="t('users.roles.take', { role: roleLabel(membership.role) })"
              :title="t('users.roles.take', { role: roleLabel(membership.role) })"
              @click="take(membership)"
            />
          </li>
        </ul>

        <form v-if="options.length" class="flex flex-col gap-3 border-t border-default pt-4" @submit.prevent="give">
          <UFormField :label="t('users.roles.role')">
            <USelect
              v-model="role"
              :items="roleItems"
              :placeholder="t('users.roles.choose')"
              class="w-full"
              data-testid="user-role-select"
            />
          </UFormField>
          <template v-if="chosen">
            <p class="text-xs text-muted">
              {{ chosen.abilities.length ? t('users.roles.abilities', { abilities: chosen.abilities.map(abilityLabel).join(', ') }) : t('users.roles.noAbilities') }}
            </p>
            <UAlert
              v-if="chosen.canGive.length"
              color="warning"
              variant="subtle"
              icon="i-lucide-shield-alert"
              :description="t('users.roles.canGive', { roles: chosen.canGive.map(roleLabel).join(', ') })"
            />
            <UFormField v-if="chosen.scope" :label="t('users.roles.scope', { scope: chosen.scope })">
              <USelect
                v-model="scope"
                :items="scopeItems"
                :placeholder="t('users.roles.chooseScope')"
                class="w-full"
                data-testid="user-role-scope"
              />
            </UFormField>
          </template>
          <p v-if="!user.emailVerified" class="text-xs text-muted">
            {{ t('users.roles.needsConfirmed') }}
          </p>
          <div class="flex justify-end">
            <UButton type="submit" :label="t('users.roles.give')" :disabled="!canGive || !user.emailVerified" />
          </div>
        </form>
        <p v-else class="text-sm text-muted">
          {{ t('users.roles.noPlugins') }}
        </p>
      </div>
    </template>
  </UModal>
</template>
