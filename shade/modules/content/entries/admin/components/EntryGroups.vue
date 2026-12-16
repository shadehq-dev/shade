<script setup lang="ts">
/**
 * The team groups an entry belongs to (decision 0010 point 19), for admins in the entry editor: its creator's when it
 * was made. A change is saved at once (audited); team members whose role is limited to their groups' entries may change
 * it when they share one of these groups.
 */
const props = defineProps<{ collection: string, entryId: string }>()
const { t } = useI18n()
const toast = useToast()

const path = computed(() => `/api/collections/${props.collection}/${props.entryId}/groups`)
/** A team group as `/api/team/groups` lists it: what this field needs of it. */
interface Group { id: string, name: string }
const { data: groups } = await useFetch<Group[]>('/api/team/groups', { default: () => [] })
const { data: chosen } = await useFetch<string[]>(path, { default: () => [] })
const items = computed(() => groups.value.map(group => ({ label: group.name, value: group.id })))

const { busy, run: save } = useApiAction(async (next: string[]) => {
  chosen.value = await $fetch<string[]>(path.value, { method: 'PUT', body: { groups: next } })
  toast.add({ title: t('entries.edit.groupsSaved'), color: 'success' })
}, { failed: 'entries.edit.groupsFailed' })
</script>

<template>
  <UFormField :label="t('entries.edit.groups')" :help="t('entries.edit.groupsHelp')" name="groups">
    <USelectMenu
      :model-value="chosen"
      :items="items"
      value-key="value"
      multiple
      :loading="busy"
      class="w-full"
      data-testid="entry-groups"
      @update:model-value="save($event as string[])"
    />
  </UFormField>
</template>
