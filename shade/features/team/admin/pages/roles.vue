<script setup lang="ts">
import { listActions, roleGrants, roleView, type EntryLimits, type FieldRules } from '../../../../kernel/permissions'
import type { Paginated } from '../../../../kernel/common'
import type { TeamMember } from '../../shared/auth'
import type { BuiltInRole, CustomRole, WhyAnswer } from '../../shared/roles'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'team.manage' })

/**
 * Roles (decision 0006, decision 0050 point 3): every role in one place and one editor. The built-in roles (Admin,
 * Editor, AI) show what they hold, read only; custom roles, named sets of grants for editors ("Blog editor: only
 * posts"), are made and changed here. Admins only (`team.manage`). What stays with admins (team members, tokens, the audit
 * log, settings, plugins) is never offered.
 *
 * Plugin roles: a plugin's own roles show as "<Plugin>: <Role>". Their required actions are locked, only the plugin's
 * own actions are offered, and the roles their holders give (`team.roles.give`) are shown, fixed by the plugin.
 *
 * Conditions on a collection's grants (decision 0050 point 2): field rules (decision 0006 point 16), each field of a
 * collection the role may read Edit, Read only or Hidden; and entry limits (point 17), editing, deleting and
 * publishing a collection's entries limited to the member's groups (and their own), or to their own. A plugin's role
 * holds no collection's actions, so it has neither.
 *
 * "Why can't they?" (decision 0050 point 7): a team member and an action, answered with `decide`'s reason.
 */
const { t, te } = useI18n()
const roleName = useRoleName()
const nameOf = useActionLabel()
const text = (value: string) => (te(value) ? t(value) : value)
const toast = useToast()
const confirm = useConfirm()

useSeoMeta({ title: () => t('team.customRoles.pageTitle') })

const { data: roles, error, refresh } = await useFetch<CustomRole[]>('/api/roles', { default: () => [] })
const { data: builtIn } = await useFetch<BuiltInRole[]>('/api/roles/built-in', { default: () => [] })
const { data: assignable } = await useFetch<string[]>('/api/roles/actions', { default: () => [] })

const editing = ref<CustomRole | null>(null)
/** A built-in role shown in the editor, read only. */
const viewing = ref<BuiltInRole | null>(null)
const open = ref(false)
const state = reactive({ key: '', name: '', description: '', actions: [] as string[], fieldRules: {} as FieldRules, entryLimits: {} as EntryLimits })
/** A plugin role's name and description as the dialog first showed them: unchanged, they are saved as the plugin's keys. */
const shown = reactive({ name: '', description: '' })
const keyTouched = ref(false)
/** Someone else saved the role while the dialog was open: nothing more is sent until it is read again. */
const conflict = ref(false)

function startNew() {
  conflict.value = false
  editing.value = null
  viewing.value = null
  Object.assign(state, { key: '', name: '', description: '', actions: [], fieldRules: {}, entryLimits: {} })
  keyTouched.value = false
  open.value = true
}

function startEdit(role: CustomRole) {
  conflict.value = false
  editing.value = role
  viewing.value = null
  const view = roleView(role.grants)
  Object.assign(shown, { name: text(role.name), description: text(role.description) })
  Object.assign(state, { key: role.key, name: shown.name, description: shown.description, actions: view.actions, fieldRules: view.fieldRules, entryLimits: view.entryLimits })
  open.value = true
}

function startView(role: BuiltInRole) {
  conflict.value = false
  editing.value = null
  viewing.value = role
  Object.assign(state, { key: role.key, name: t(`team.roles.${role.key}`), description: '', actions: role.grants.map(grant => grant.action), fieldRules: {}, entryLimits: {} })
  open.value = true
}

/** What the dialog offers: a built-in role what it holds (locked), a plugin role only its plugin's actions, an admin's role every action admins may give. */
const offered = computed(() => {
  if (viewing.value) return state.actions
  const plugin = editing.value?.plugin
  return plugin ? assignable.value.filter(action => action.startsWith(`${plugin}.`)) : assignable.value
})
const locked = computed(() => (viewing.value ? state.actions : editing.value?.required))
/** The collections whose fields may get rules: those the role may read (none for a plugin's or a built-in role). */
const { all: collections } = useCollections()
const readable = computed(() => editing.value?.plugin || viewing.value ? [] : collections.filter(collection => state.actions.includes(`collections.${collection.slug}.read`)))
/** The rules of the collections the role may read: those of a collection it no longer reads go with the save. */
const keptRules = (): FieldRules => Object.fromEntries(Object.entries(state.fieldRules).filter(([slug]) => readable.value.some(collection => collection.slug === slug)))

/** The collections whose entries may be limited: those (not singletons) whose entries the role may edit, delete or publish. */
const changeable = computed(() => editing.value?.plugin || viewing.value
  ? []
  : collections.filter(collection => !collection.singleton && ['update', 'delete', 'publish'].some(verb => state.actions.includes(`collections.${collection.slug}.${verb}`))))
/** The limits of the collections the role may still change: those of a collection it no longer changes go with the save. */
const keptLimits = (): EntryLimits => Object.fromEntries(Object.entries(state.entryLimits).filter(([slug]) => changeable.value.some(collection => collection.slug === slug)))

/** The roles a plugin role's holders give and take (its `team.roles.give`), by name. */
const givenNames = (role: CustomRole) => roleView(role.grants).gives.map(key => roles.value.find(other => other.key === key)).filter(other => !!other).map(other => roleName(other!)).join(', ')
const actionCount = (role: { grants: CustomRole['grants'] }) => roleView(role.grants).actions.length

// A new role's key follows its name until edited: "Blog editor" → blog-editor.
watch(() => state.name, (name) => {
  if (editing.value || viewing.value || keyTouched.value) return
  state.key = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
})

const { busy: saving, run: save } = useApiAction(async () => {
  // A plugin role's label and description stay the plugin's (translated) until the admin changes them.
  const plugin = editing.value?.plugin
  const body = {
    name: plugin && state.name === shown.name ? editing.value!.name : state.name,
    description: plugin && state.description === shown.description ? editing.value!.description : state.description,
    // The role's grants, with each collection's field rules and entry limit on its grants (decision 0050 point 2).
    grants: roleGrants(plugin ? { actions: state.actions } : { actions: state.actions, fieldRules: keptRules(), entryLimits: keptLimits() })
  }
  if (editing.value) {
    try {
      // Saved against the role as the dialog read it: a stale dialog never puts back what another admin changed.
      await $fetch(`/api/roles/${editing.value.key}`, { method: 'PUT', body: { ...body, baseUpdatedAt: editing.value.updatedAt } })
    } catch (error) {
      if (!isChangedMeanwhile(error)) throw error
      conflict.value = true
      return
    }
  } else {
    await $fetch('/api/roles', { method: 'POST', body: { ...body, key: state.key } })
  }
  toast.add({ title: t('team.customRoles.saved', { name: text(state.name) }), color: 'success' })
  open.value = false
  await refresh()
}, { failed: 'team.customRoles.saveFailed' })

/** Reads the role again after someone else saved it: the changes made in the dialog go. */
const reload = useReloadedEditor(refresh, (key: string | undefined) => roles.value.find(role => role.key === key), startEdit, () => {
  open.value = false
})
const reloadRole = () => reload(editing.value?.key)

async function remove(role: CustomRole) {
  const ok = await confirm({ title: t('team.customRoles.deleteTitle', { name: roleName(role) }), description: t('team.customRoles.deleteDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/roles/${role.key}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('team.customRoles.deleted', { name: roleName(role) }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('team.customRoles.deleteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

// "Why can't they?": a member and an action, answered by the API with `decide`'s reason.
// The team searched on the server as the admin types (name or email), 20 at a time.
const memberSearch = ref('')
const { data: team } = await useFetch<Paginated<TeamMember>>('/api/team', { query: { perPage: 20, search: memberSearch }, default: () => ({ items: [], total: 0, page: 1, perPage: 20 }) })
const why = reactive({ member: undefined as string | undefined, action: undefined as string | undefined })
const answer = ref<WhyAnswer | null>(null)
/** Who and what the answer is about, kept as they were asked: a later search changes the list, not the answer. */
const asked = reactive({ member: '', action: '' })
const memberItems = computed(() => team.value.items.map(member => ({ label: member.name, value: member.id })))
const actionItems = computed(() => listActions().map(action => ({ label: nameOf(action).label, value: action })))
watch(() => [why.member, why.action], () => {
  answer.value = null
})
const { busy: asking, run: ask } = useApiAction(async () => {
  if (!why.member || !why.action) return
  Object.assign(asked, { member: team.value.items.find(item => item.id === why.member)?.name ?? asked.member, action: nameOf(why.action).label })
  answer.value = await $fetch<WhyAnswer>('/api/roles/why', { query: { member: why.member, action: why.action } })
}, { failed: 'team.customRoles.why.failed' })

/** The answer as a sentence: who, which action, and `decide`'s reason with its class. */
const answerText = computed(() => {
  const current = answer.value
  if (!current) return ''
  const { member, action } = asked
  const known = roles.value.find(role => role.key === current.role)
  const role = known ? roleName(known) : te(`team.roles.${current.role}`) ? t(`team.roles.${current.role}`) : current.role
  if (current.allowed) return t('team.customRoles.why.allowed', { member, action })
  if (current.reason === 'ceiling') return t(`team.customRoles.why.ceiling.${current.class ?? 'admin'}`, { member, action })
  return t(`team.customRoles.why.${current.reason ?? 'not-granted'}`, { member, action, role })
})
</script>

<template>
  <UDashboardPanel id="roles">
    <template #header>
      <UDashboardNavbar :title="t('team.customRoles.pageTitle')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton icon="i-lucide-plus" :label="t('team.customRoles.new')" @click="startNew" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage :intro="t('team.customRoles.intro')">
        <UCard data-testid="role-why">
          <div class="flex flex-col gap-3">
            <div>
              <h2 class="font-semibold text-highlighted">
                {{ t('team.customRoles.why.title') }}
              </h2>
              <p class="mt-1 text-sm text-muted">
                {{ t('team.customRoles.why.intro') }}
              </p>
            </div>
            <div class="flex flex-wrap items-end gap-3">
              <UFormField :label="t('team.customRoles.why.member')" name="why-member" class="min-w-56 flex-1">
                <USelectMenu
                  v-model="why.member"
                  v-model:search-term="memberSearch"
                  :items="memberItems"
                  value-key="value"
                  ignore-filter
                  class="w-full"
                  data-testid="role-why-member"
                />
              </UFormField>
              <UFormField :label="t('team.customRoles.why.action')" name="why-action" class="min-w-56 flex-1">
                <USelectMenu
                  v-model="why.action"
                  :items="actionItems"
                  value-key="value"
                  class="w-full"
                  data-testid="role-why-action"
                />
              </UFormField>
              <UButton
                :label="t('team.customRoles.why.check')"
                :loading="asking"
                :disabled="!why.member || !why.action"
                data-testid="role-why-check"
                @click="ask"
              />
            </div>
            <p
              v-if="answer"
              role="status"
              class="text-sm"
              :class="answer.allowed ? 'text-success' : 'text-highlighted'"
              data-testid="role-why-answer"
            >
              {{ answerText }}
            </p>
          </div>
        </UCard>

        <h2 class="mt-2 font-semibold text-highlighted">
          {{ t('team.customRoles.builtIn') }}
        </h2>
        <UCard v-for="role in builtIn" :key="role.key" :data-testid="`role-built-in-${role.key}`">
          <div class="flex items-start gap-4">
            <div class="min-w-0 flex-1">
              <h3 class="font-semibold text-highlighted">
                {{ t(`team.roles.${role.key}`) }}
              </h3>
              <p class="mt-1 text-xs text-dimmed">
                {{ t('team.customRoles.builtInSummary', { actions: actionCount(role) }) }}
              </p>
            </div>
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-lucide-eye"
              :label="t('team.customRoles.view')"
              @click="startView(role)"
            />
          </div>
        </UCard>

        <h2 class="mt-2 font-semibold text-highlighted">
          {{ t('team.customRoles.custom') }}
        </h2>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!roles.length" icon="i-lucide-user-cog" :title="t('team.customRoles.none')" />
        <UCard v-for="role in roles" :key="role.key" :data-testid="`role-${role.key}`">
          <div class="flex items-start gap-4">
            <div class="min-w-0 flex-1">
              <h3 class="font-semibold text-highlighted">
                {{ roleName(role) }}
              </h3>
              <p v-if="role.description" class="mt-1 text-sm text-muted">
                {{ text(role.description) }}
              </p>
              <p v-if="roleView(role.grants).gives.length" class="mt-1 text-sm text-muted" data-testid="role-gives">
                {{ t('team.customRoles.gives', { roles: givenNames(role) }) }}
              </p>
              <p class="mt-1 text-xs text-dimmed">
                {{ t('team.customRoles.summary', { actions: actionCount(role), teamMembers: role.teamMembers }) }}
              </p>
            </div>
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-lucide-pencil"
              :label="t('common.actions.edit')"
              @click="startEdit(role)"
            />
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-lucide-trash"
              :aria-label="`${t('common.actions.delete')}: ${roleName(role)}`"
              :title="`${t('common.actions.delete')}: ${roleName(role)}`"
              @click="remove(role)"
            />
          </div>
        </UCard>
      </AdminPage>

      <UModal
        v-model:open="open"
        :title="viewing ? t(`team.roles.${viewing.key}`) : editing ? t('team.customRoles.editTitle', { name: roleName(editing) }) : t('team.customRoles.new')"
        :ui="{ content: 'max-w-2xl' }"
      >
        <template #body>
          <div class="flex flex-col gap-4 text-sm">
            <ChangedMeanwhileAlert v-if="conflict" test-id="role-conflict" @reload="reloadRole" />
            <p v-if="viewing" class="text-muted" data-testid="role-built-in">
              {{ t('team.customRoles.builtInNote') }}
            </p>
            <template v-else>
              <UFormField :label="t('team.customRoles.name')" name="name" required>
                <UInput v-model="state.name" class="w-full" autofocus />
              </UFormField>
              <UFormField
                v-if="!editing"
                :label="t('team.customRoles.key')"
                name="key"
                :help="t('team.customRoles.keyHelp')"
              >
                <UInput v-model="state.key" class="w-full font-mono" @update:model-value="keyTouched = true" />
              </UFormField>
              <UFormField :label="t('team.customRoles.description')" name="description">
                <UInput v-model="state.description" class="w-full" />
              </UFormField>
            </template>
            <div class="flex flex-col gap-3" data-testid="role-actions">
              <p class="font-medium text-highlighted">
                {{ t('team.customRoles.actions') }}
              </p>
              <ActionPicker v-model="state.actions" :actions="offered" :locked="locked" />
              <p v-if="editing && roleView(editing.grants).gives.length" class="text-sm text-muted">
                {{ t('team.customRoles.givesFixed', { roles: givenNames(editing) }) }}
              </p>
              <p v-if="!viewing" class="text-xs text-dimmed">
                {{ editing?.plugin ? t('team.customRoles.pluginOnly') : t('team.customRoles.adminOnly') }}
              </p>
            </div>
            <div v-if="readable.length" class="flex flex-col gap-3" data-testid="role-fields">
              <p class="font-medium text-highlighted">
                {{ t('team.customRoles.fields') }}
              </p>
              <p class="text-xs text-dimmed">
                {{ t('team.customRoles.fieldsIntro') }}
              </p>
              <FieldRulesPicker v-model="state.fieldRules" :collections="readable" />
            </div>
            <div v-if="changeable.length" class="flex flex-col gap-3" data-testid="role-entries">
              <p class="font-medium text-highlighted">
                {{ t('team.customRoles.entries') }}
              </p>
              <p class="text-xs text-dimmed">
                {{ t('team.customRoles.entriesIntro') }}
              </p>
              <EntryLimitsPicker v-model="state.entryLimits" :collections="changeable" />
            </div>
          </div>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="viewing ? t('common.actions.close') : t('common.actions.cancel')"
              @click="open = false"
            />
            <UButton
              v-if="!viewing"
              :label="t('common.actions.save')"
              :loading="saving"
              :disabled="conflict || !state.name.trim() || (!editing && !state.key)"
              @click="save"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
