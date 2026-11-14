<script setup lang="ts">
import type { EntryLimits, FieldRules } from '../../../../kernel/permissions'
import type { CustomRole } from '../../shared/roles'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'team.manage' })

/**
 * Custom roles (decision 0006): named sets of actions for editors, e.g. "Blog editor: only posts". An editor with
 * one has exactly its actions instead of the editor defaults. Admins only (`team.manage`). What stays with admins
 * (users, tokens, the audit log, settings, plugins) is never offered.
 *
 * Plugin roles: a plugin's own roles show as "<Plugin>: <Role>". Their required actions are locked, only the plugin's
 * own actions are offered, and whose members their holders manage is shown, fixed by the plugin.
 *
 * Field rules (decision 0006 point 16): each collection the role may read expands to its fields, each Edit, Read only
 * or Hidden. A plugin's role holds no collection's actions, so it has none.
 *
 * Entry limits (decision 0006 point 17): each collection whose entries the role may edit, delete or publish can be
 * limited to the entries of the member's groups (and their own), or to their own.
 */
const { t, te } = useI18n()
const roleName = useRoleName()
const text = (value: string) => (te(value) ? t(value) : value)
const toast = useToast()
const confirm = useConfirm()

useSeoMeta({ title: () => t('team.customRoles.pageTitle') })

const { data: roles, error, refresh } = await useFetch<CustomRole[]>('/api/roles', { default: () => [] })
const { data: assignable } = await useFetch<string[]>('/api/roles/actions', { default: () => [] })

const editing = ref<CustomRole | null>(null)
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
  Object.assign(state, { key: '', name: '', description: '', actions: [], fieldRules: {}, entryLimits: {} })
  keyTouched.value = false
  open.value = true
}

function startEdit(role: CustomRole) {
  conflict.value = false
  editing.value = role
  Object.assign(shown, { name: text(role.name), description: text(role.description) })
  Object.assign(state, { key: role.key, name: shown.name, description: shown.description, actions: [...role.actions], fieldRules: structuredClone(toRaw(role.fieldRules)), entryLimits: { ...role.entryLimits } })
  open.value = true
}

/** What the dialog offers: a plugin role only its plugin's actions, an admin's role every action admins may give. */
const offered = computed(() => {
  const plugin = editing.value?.plugin
  return plugin ? assignable.value.filter(action => action.startsWith(`${plugin}.`)) : assignable.value
})
/** The collections whose fields may get rules: those the role may read (none for a plugin's role). */
const { all: collections } = useCollections()
const readable = computed(() => editing.value?.plugin ? [] : collections.filter(collection => state.actions.includes(`collections.${collection.slug}.read`)))
/** The rules of the collections the role may read: those of a collection it no longer reads go with the save. */
const keptRules = (): FieldRules => Object.fromEntries(Object.entries(state.fieldRules).filter(([slug]) => readable.value.some(collection => collection.slug === slug)))

/** The collections whose entries may be limited: those (not singletons) whose entries the role may edit, delete or publish. */
const changeable = computed(() => editing.value?.plugin
  ? []
  : collections.filter(collection => !collection.singleton && ['update', 'delete', 'publish'].some(verb => state.actions.includes(`collections.${collection.slug}.${verb}`))))
/** The limits of the collections the role may still change: those of a collection it no longer changes go with the save. */
const keptLimits = (): EntryLimits => Object.fromEntries(Object.entries(state.entryLimits).filter(([slug]) => changeable.value.some(collection => collection.slug === slug)))

/** The names of the roles a plugin role's holders manage. */
const managedNames = (role: CustomRole) => role.manages.map(key => roles.value.find(other => other.key === key)).filter(other => !!other).map(other => roleName(other!)).join(', ')

// A new role's key follows its name until edited: "Blog editor" → blog-editor.
watch(() => state.name, (name) => {
  if (editing.value || keyTouched.value) return
  state.key = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
})

const { busy: saving, run: save } = useApiAction(async () => {
  // A plugin role's label and description stay the plugin's (translated) until the admin changes them.
  const plugin = editing.value?.plugin
  const body = {
    name: plugin && state.name === shown.name ? editing.value!.name : state.name,
    description: plugin && state.description === shown.description ? editing.value!.description : state.description,
    actions: state.actions,
    ...(plugin ? {} : { fieldRules: keptRules(), entryLimits: keptLimits() })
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
async function reloadRole() {
  const key = editing.value?.key
  await refresh()
  const fresh = roles.value.find(role => role.key === key)
  if (fresh) startEdit(fresh)
  else open.value = false
}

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
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!roles.length" icon="i-lucide-user-cog" :title="t('team.customRoles.none')" />
        <UCard v-for="role in roles" :key="role.key" :data-testid="`role-${role.key}`">
          <div class="flex items-start gap-4">
            <div class="min-w-0 flex-1">
              <h2 class="font-semibold text-highlighted">
                {{ roleName(role) }}
              </h2>
              <p v-if="role.description" class="mt-1 text-sm text-muted">
                {{ text(role.description) }}
              </p>
              <p v-if="role.manages.length" class="mt-1 text-sm text-muted" data-testid="role-manages">
                {{ t('team.customRoles.manages', { roles: managedNames(role) }) }}
              </p>
              <p class="mt-1 text-xs text-dimmed">
                {{ t('team.customRoles.summary', { actions: role.actions.length, users: role.users }) }}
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

      <UModal v-model:open="open" :title="editing ? t('team.customRoles.editTitle', { name: roleName(editing) }) : t('team.customRoles.new')" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <div class="flex flex-col gap-4 text-sm">
            <ChangedMeanwhileAlert v-if="conflict" test-id="role-conflict" @reload="reloadRole" />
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
            <div class="flex flex-col gap-3" data-testid="role-actions">
              <p class="font-medium text-highlighted">
                {{ t('team.customRoles.actions') }}
              </p>
              <ActionPicker v-model="state.actions" :actions="offered" :locked="editing?.required" />
              <p v-if="editing?.manages.length" class="text-sm text-muted">
                {{ t('team.customRoles.managesFixed', { roles: managedNames(editing) }) }}
              </p>
              <p class="text-xs text-dimmed">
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
              :label="t('common.actions.cancel')"
              @click="open = false"
            />
            <UButton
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
