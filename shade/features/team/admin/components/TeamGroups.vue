<script setup lang="ts">
import type { TeamMember } from '../../shared/auth'
import type { TeamGroup } from '../../shared/groups'
import type { Paginated } from '../../../../kernel/common'

/**
 * Team groups (decision 0006 point 17), the Team screen's Groups tab: admins make groups, rename them, put team members
 * in them (a member may be in several) and delete them. An entry belongs to its creator's groups when it is made, and a
 * custom role may limit what its members change to their groups' entries. Deleting a group takes it off every entry.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()

const { data: groups, error, refresh } = await useFetch<TeamGroup[]>('/api/team/groups', { default: () => [] })
const { data: people } = await useFetch<Paginated<TeamMember>>('/api/team', { query: { perPage: 100 }, default: () => ({ items: [], total: 0, page: 1, perPage: 100 }) })
const memberItems = computed(() => people.value.items.map(member => ({ label: member.name, value: member.id, description: member.email })))
const nameOf = (id: string) => people.value.items.find(member => member.id === id)?.name ?? t('team.groups.unknownMember')

const open = ref(false)
const editing = ref<TeamGroup | null>(null)
const state = reactive({ name: '', members: [] as string[] })
/** Someone else saved the group while the dialog was open: nothing more is sent until it is read again. */
const conflict = ref(false)

function startNew() {
  conflict.value = false
  editing.value = null
  Object.assign(state, { name: '', members: [] })
  open.value = true
}

function startEdit(group: TeamGroup) {
  conflict.value = false
  editing.value = group
  Object.assign(state, { name: group.name, members: [...group.members] })
  open.value = true
}

const { busy: saving, run: save } = useApiAction(async () => {
  const body = { name: state.name, members: state.members }
  if (editing.value) {
    try {
      await $fetch(`/api/team/groups/${editing.value.id}`, { method: 'PATCH', body: { ...body, baseUpdatedAt: editing.value.updatedAt } })
    } catch (error) {
      if (!isChangedMeanwhile(error)) throw error
      conflict.value = true
      return
    }
  } else {
    await $fetch('/api/team/groups', { method: 'POST', body })
  }
  toast.add({ title: t('team.groups.saved', { name: state.name }), color: 'success' })
  open.value = false
  await refresh()
}, { failed: 'team.groups.saveFailed' })

const reload = useReloadedEditor(refresh, (id: string | undefined) => groups.value.find(group => group.id === id), startEdit, () => {
  open.value = false
})
const reloadGroup = () => reload(editing.value?.id)

async function remove(group: TeamGroup) {
  const ok = await confirm({ title: t('team.groups.deleteTitle', { name: group.name }), description: t('team.groups.deleteDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/team/groups/${group.id}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('team.groups.deleted', { name: group.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('team.groups.deleteFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm text-muted">
        {{ t('team.groups.intro') }}
      </p>
      <UButton icon="i-lucide-plus" :label="t('team.groups.new')" @click="startNew" />
    </div>
    <ListError v-if="error" :error="error" @retry="refresh()" />
    <ListEmpty v-else-if="!groups.length" icon="i-lucide-users-round" :title="t('team.groups.none')" />
    <UCard v-for="group in groups" :key="group.id" :data-testid="`group-${group.name}`">
      <div class="flex items-start gap-4">
        <div class="min-w-0 flex-1">
          <h2 class="font-semibold text-highlighted">
            {{ group.name }}
          </h2>
          <p class="mt-1 text-sm text-muted">
            {{ group.members.length ? group.members.map(nameOf).join(', ') : t('team.groups.noMembers') }}
          </p>
        </div>
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-pencil"
          :label="t('common.actions.edit')"
          :aria-label="`${t('common.actions.edit')}: ${group.name}`"
          @click="startEdit(group)"
        />
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          icon="i-lucide-trash"
          :aria-label="`${t('common.actions.delete')}: ${group.name}`"
          :title="`${t('common.actions.delete')}: ${group.name}`"
          @click="remove(group)"
        />
      </div>
    </UCard>

    <UModal v-model:open="open" :title="editing ? t('team.groups.editTitle', { name: editing.name }) : t('team.groups.new')">
      <template #body>
        <div class="flex flex-col gap-4 text-sm">
          <ChangedMeanwhileAlert v-if="conflict" test-id="group-conflict" @reload="reloadGroup" />
          <UFormField :label="t('team.groups.name')" name="name" required>
            <UInput v-model="state.name" class="w-full" autofocus />
          </UFormField>
          <UFormField :label="t('team.groups.members')" name="members" :help="t('team.groups.membersHelp')">
            <USelectMenu
              v-model="state.members"
              :items="memberItems"
              value-key="value"
              multiple
              class="w-full"
              data-testid="group-members"
            />
          </UFormField>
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
            :disabled="conflict || !state.name.trim()"
            @click="save"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>
