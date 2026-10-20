<script setup lang="ts">
import type { VisitorGroupOption, VisitorMembership } from '../../shared/groups'
import type { Visitor } from '../../shared/visitors'

/**
 * A visitor's groups (decision 0070): the groups plugins declare, given and taken by admins (`visitors.groups`). A
 * group with a scope is given for one of its rows (a location, a team); a group whose members give groups themselves
 * says so, since giving it raises a security alert. Taking one away counts at once, on the visitor's next request.
 */
const props = defineProps<{ visitor: Visitor }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const toast = useToast()

const { data: options } = await useFetch<VisitorGroupOption[]>('/api/visitors/groups', { default: () => [] })
const { data: memberships, refresh, error } = await useFetch<VisitorMembership[]>(() => `/api/visitors/${props.visitor.id}/groups`, { default: () => [] })

const group = ref<string | undefined>(undefined)
const scope = ref<string | undefined>(undefined)
const chosen = computed(() => options.value.find(option => option.group === group.value) ?? null)
watch(group, () => {
  scope.value = undefined
})
const groupItems = computed(() => options.value.map(option => ({ label: option.group, value: option.group })))
const scopeItems = computed(() => (chosen.value?.scopes ?? []).map(row => ({ label: row.label, value: row.id })))
const canGive = computed(() => !!chosen.value && (!chosen.value.scope || !!scope.value))

async function give() {
  if (!chosen.value) return
  try {
    memberships.value = await $fetch<VisitorMembership[]>(`/api/visitors/${props.visitor.id}/groups`, { method: 'POST', body: { group: chosen.value.group, scope: chosen.value.scope ? scope.value : null } })
    toast.add({ title: t('visitors.groups.given'), color: 'success' })
    group.value = undefined
  } catch (failure) {
    toast.add({ title: t('visitors.groups.failed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

async function take(membership: VisitorMembership) {
  try {
    memberships.value = await $fetch<VisitorMembership[]>(`/api/visitors/${props.visitor.id}/groups/${membership.id}`, { method: 'DELETE' })
    toast.add({ title: t('visitors.groups.taken'), color: 'success' })
  } catch (failure) {
    toast.add({ title: t('visitors.groups.failed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

const givenBy = (membership: VisitorMembership) => membership.givenBy
  ? t(membership.givenBy.kind === 'admin' ? 'visitors.groups.byAdmin' : 'visitors.groups.byVisitor', { name: membership.givenBy.name ?? '?' })
  : t('visitors.groups.byNobody')
</script>

<template>
  <UModal v-model:open="open" :title="t('visitors.groups.title', { name: visitor.name })" :description="t('visitors.groups.intro')">
    <template #body>
      <div class="flex flex-col gap-4" data-testid="visitor-groups">
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <p v-else-if="!memberships.length" class="text-sm text-muted">
          {{ t('visitors.groups.none') }}
        </p>
        <ul v-else class="flex flex-col gap-2">
          <li
            v-for="membership in memberships"
            :key="membership.id"
            class="flex items-center justify-between gap-2"
            :data-testid="`visitor-group-${membership.group}`"
          >
            <div class="min-w-0">
              <p class="font-medium">
                <code>{{ membership.group }}</code>
                <span v-if="membership.scope"> · {{ membership.scopeLabel ?? membership.scope }}</span>
                <UBadge
                  v-if="!membership.known"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  class="ml-1"
                  :label="t('visitors.groups.unknown')"
                />
                <UBadge
                  v-else-if="membership.outdated"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="ml-1"
                  :label="t('visitors.groups.outdated')"
                  :data-testid="`visitor-group-outdated-${membership.id}`"
                />
              </p>
              <p class="text-xs text-muted">
                {{ givenBy(membership) }} · {{ timeAgo(membership.createdAt) }}
              </p>
            </div>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-lucide-x"
              :aria-label="t('visitors.groups.take', { group: membership.group })"
              @click="take(membership)"
            />
          </li>
        </ul>

        <form v-if="options.length" class="flex flex-col gap-3 border-t border-default pt-4" @submit.prevent="give">
          <UFormField :label="t('visitors.groups.group')">
            <USelect
              v-model="group"
              :items="groupItems"
              :placeholder="t('visitors.groups.choose')"
              class="w-full"
              data-testid="visitor-group-select"
            />
          </UFormField>
          <template v-if="chosen">
            <p class="text-xs text-muted">
              {{ chosen.abilities.length ? t('visitors.groups.abilities', { abilities: chosen.abilities.join(', ') }) : t('visitors.groups.noAbilities') }}
            </p>
            <UAlert
              v-if="chosen.assigns.length"
              color="warning"
              variant="subtle"
              icon="i-lucide-shield-alert"
              :description="t('visitors.groups.assigns', { groups: chosen.assigns.join(', ') })"
            />
            <UFormField v-if="chosen.scope" :label="t('visitors.groups.scope', { scope: chosen.scope })">
              <USelect
                v-model="scope"
                :items="scopeItems"
                :placeholder="t('visitors.groups.chooseScope')"
                class="w-full"
                data-testid="visitor-group-scope"
              />
            </UFormField>
          </template>
          <p v-if="!visitor.emailVerified" class="text-xs text-muted">
            {{ t('visitors.groups.needsConfirmed') }}
          </p>
          <div class="flex justify-end">
            <UButton type="submit" :label="t('visitors.groups.give')" :disabled="!canGive || !visitor.emailVerified" />
          </div>
        </form>
        <p v-else class="text-sm text-muted">
          {{ t('visitors.groups.noPlugins') }}
        </p>
      </div>
    </template>
  </UModal>
</template>
