<script setup lang="ts">
import type { CustomRole } from '../../shared/roles'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'users.manage' })

/**
 * Custom roles (decision 0036): named sets of actions for editors, e.g. "Blog editor: only posts". An editor with
 * one has exactly its actions instead of the editor defaults. Admins only (`users.manage`). What stays with admins
 * (users, tokens, the audit log, settings, plugins) is never offered.
 */
const { t, te } = useI18n()
const toast = useToast()
const confirm = useConfirm()

useSeoMeta({ title: () => t('users.customRoles.pageTitle') })

const { data: roles, error, refresh } = await useFetch<CustomRole[]>('/api/roles', { default: () => [] })
const { data: assignable } = await useFetch<string[]>('/api/roles/actions', { default: () => [] })

const collections = computed(() => useCollections().bySlug)

interface Group {
  key: string
  label: string
  actions: { action: string, label: string }[]
}

const verbLabel = (verb: string) => (te(`users.customRoles.verbs.${verb}`) ? t(`users.customRoles.verbs.${verb}`) : verb)

/** The actions grouped as an admin thinks of them: an area (Pages, Media), each collection, each plugin. */
const groups = computed<Group[]>(() => {
  const map = new Map<string, Group>()
  for (const action of assignable.value) {
    const parts = action.split('.')
    let key: string
    let label: string
    let verb: string
    if (parts[0] === 'collections' && parts.length === 3) {
      key = `collections.${parts[1]}`
      label = collections.value.get(parts[1]!)?.labels.plural ?? parts[1]!
      verb = parts[2]!
    } else {
      key = parts[0]!
      label = te(`users.customRoles.areas.${key}`) ? t(`users.customRoles.areas.${key}`) : key
      verb = parts.slice(1).join('.')
    }
    if (!map.has(key)) map.set(key, { key, label, actions: [] })
    map.get(key)!.actions.push({ action, label: verbLabel(verb) })
  }
  return [...map.values()]
})

const editing = ref<CustomRole | null>(null)
const open = ref(false)
const saving = ref(false)
const state = reactive({ key: '', name: '', description: '', actions: [] as string[] })
const keyTouched = ref(false)

function startNew() {
  editing.value = null
  Object.assign(state, { key: '', name: '', description: '', actions: [] })
  keyTouched.value = false
  open.value = true
}

function startEdit(role: CustomRole) {
  editing.value = role
  Object.assign(state, { key: role.key, name: role.name, description: role.description, actions: [...role.actions] })
  open.value = true
}

// A new role's key follows its name until edited: "Blog editor" → blog-editor.
watch(() => state.name, (name) => {
  if (editing.value || keyTouched.value) return
  state.key = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
})

const has = (action: string) => state.actions.includes(action)
function toggle(action: string, on: boolean) {
  state.actions = on ? [...new Set([...state.actions, action])] : state.actions.filter(item => item !== action)
}
const allIn = (group: Group) => group.actions.every(item => has(item.action))
function toggleGroup(group: Group, on: boolean) {
  for (const item of group.actions) toggle(item.action, on)
}

async function save() {
  saving.value = true
  try {
    const body = { name: state.name, description: state.description, actions: state.actions }
    if (editing.value) await $fetch(`/api/roles/${editing.value.key}`, { method: 'PUT', body })
    else await $fetch('/api/roles', { method: 'POST', body: { ...body, key: state.key } })
    toast.add({ title: t('users.customRoles.saved', { name: state.name }), color: 'success' })
    open.value = false
    await refresh()
  } catch (error) {
    toast.add({ title: t('users.customRoles.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function remove(role: CustomRole) {
  const ok = await confirm({ title: t('users.customRoles.deleteTitle', { name: role.name }), description: t('users.customRoles.deleteDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/roles/${role.key}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('users.customRoles.deleted', { name: role.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('users.customRoles.deleteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <UDashboardPanel id="roles">
    <template #header>
      <UDashboardNavbar :title="t('users.customRoles.pageTitle')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton icon="i-lucide-plus" :label="t('users.customRoles.new')" @click="startNew" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <p class="text-sm text-muted">
          {{ t('users.customRoles.intro') }}
        </p>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!roles.length" icon="i-lucide-user-cog" :title="t('users.customRoles.none')" />
        <UCard v-for="role in roles" :key="role.key" :data-testid="`role-${role.key}`">
          <div class="flex items-start gap-4">
            <div class="min-w-0 flex-1">
              <h2 class="font-semibold text-highlighted">
                {{ role.name }}
              </h2>
              <p v-if="role.description" class="mt-1 text-sm text-muted">
                {{ role.description }}
              </p>
              <p class="mt-1 text-xs text-dimmed">
                {{ t('users.customRoles.summary', { actions: role.actions.length, users: role.users }) }}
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
              :aria-label="`${t('common.actions.delete')}: ${role.name}`"
              @click="remove(role)"
            />
          </div>
        </UCard>
      </div>

      <UModal v-model:open="open" :title="editing ? t('users.customRoles.editTitle', { name: editing.name }) : t('users.customRoles.new')" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <div class="flex flex-col gap-4 text-sm">
            <UFormField :label="t('users.customRoles.name')" name="name" required>
              <UInput v-model="state.name" class="w-full" autofocus />
            </UFormField>
            <UFormField
              v-if="!editing"
              :label="t('users.customRoles.key')"
              name="key"
              :help="t('users.customRoles.keyHelp')"
            >
              <UInput v-model="state.key" class="w-full font-mono" @update:model-value="keyTouched = true" />
            </UFormField>
            <UFormField :label="t('users.customRoles.description')" name="description">
              <UInput v-model="state.description" class="w-full" />
            </UFormField>
            <div class="flex flex-col gap-3" data-testid="role-actions">
              <p class="font-medium text-highlighted">
                {{ t('users.customRoles.actions') }}
              </p>
              <fieldset v-for="group in groups" :key="group.key" class="rounded-md p-3 ring ring-default">
                <legend class="px-1">
                  <UCheckbox
                    :model-value="allIn(group)"
                    :label="group.label"
                    :ui="{ label: 'font-medium' }"
                    @update:model-value="toggleGroup(group, !!$event)"
                  />
                </legend>
                <div class="mt-1 flex flex-wrap gap-x-4 gap-y-2">
                  <UCheckbox
                    v-for="item in group.actions"
                    :key="item.action"
                    :model-value="has(item.action)"
                    :label="item.label"
                    :aria-label="`${group.label}: ${item.label}`"
                    @update:model-value="toggle(item.action, !!$event)"
                  />
                </div>
              </fieldset>
              <p class="text-xs text-dimmed">
                {{ t('users.customRoles.adminOnly') }}
              </p>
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
              :disabled="!state.name.trim() || (!editing && !state.key)"
              @click="save"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
