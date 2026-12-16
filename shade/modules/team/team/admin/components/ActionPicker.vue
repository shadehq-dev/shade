<script setup lang="ts">
import { groupActions, type PickerGroup } from '../utils/action-groups.ts'

/**
 * Checkboxes for choosing actions, grouped as an admin thinks of them: an area (Pages, Media), each collection, each
 * module. Used for a custom role's actions (decision 0010) and an automation token's (decision 0010 point 14).
 */
const props = defineProps<{
  /** The actions that may be chosen. */
  actions: readonly string[]
  /** Actions that stay chosen and can't be taken off: a module role's required ones (module roles). */
  locked?: readonly string[]
  /** Shows only the actions whose name, or whose group's name, contains this text. */
  search?: string
}>()
const selected = defineModel<string[]>({ required: true })

const nameOf = useActionLabel()
const { t, te } = useI18n()
const collections = computed(() => useCollections().bySlug)

/** One group per name (Media, each collection, each module); a module and its collection with the same name are one, under their section. */
const groups = computed<PickerGroup[]>(() => groupActions(
  props.actions,
  nameOf,
  area => (area.startsWith('collections.') ? collections.value.get(area.slice('collections.'.length))?.admin?.group ?? '' : ''),
  area => (area.startsWith('collections.') ? 'collection' : te(`app.permissions.areas.${area}`) ? 'area' : 'plugin'),
  kind => t(`team.customRoles.kinds.${kind}`)
))

/** What a search shows of a group: all of it when its own name matches, else the actions that match. Ticking the group still acts on all of it. */
const shown = computed(() => {
  const needle = props.search?.trim().toLowerCase()
  if (!needle) return groups.value.map(group => ({ group, visible: group.actions }))
  return groups.value.flatMap((group) => {
    if (group.label.toLowerCase().includes(needle)) return [{ group, visible: group.actions }]
    const visible = group.actions.filter(item => item.label.toLowerCase().includes(needle))
    return visible.length ? [{ group, visible }] : []
  })
})
/** The section heading to show above a group: where the section changes. */
const headingOf = (index: number) => (shown.value[index]!.group.section && shown.value[index]!.group.section !== shown.value[index - 1]?.group.section ? shown.value[index]!.group.section : '')

const isLocked = (action: string) => props.locked?.includes(action) ?? false
const has = (action: string) => isLocked(action) || selected.value.includes(action)
function toggle(action: string, on: boolean) {
  if (isLocked(action)) return
  selected.value = on ? [...new Set([...selected.value, action])] : selected.value.filter(item => item !== action)
}
const allIn = (group: PickerGroup) => group.actions.every(item => has(item.action))
const allLocked = (group: PickerGroup) => group.actions.every(item => isLocked(item.action))
function toggleGroup(group: PickerGroup, on: boolean) {
  const own = new Set(group.actions.map(item => item.action).filter(action => !isLocked(action)))
  selected.value = on ? [...new Set([...selected.value, ...own])] : selected.value.filter(item => !own.has(item))
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p v-if="search?.trim() && !shown.length" class="text-sm text-muted" data-testid="action-picker-empty">
      {{ t('team.customRoles.noActionsFound') }}
    </p>
    <template v-for="({ group, visible }, index) in shown" :key="group.areas.join()">
      <p v-if="headingOf(index)" class="mt-1 text-xs font-medium tracking-wide text-muted uppercase">
        {{ headingOf(index) }}
      </p>
      <div
        role="group"
        :aria-label="group.label"
        class="flex flex-col gap-2 rounded-xl p-3 ring ring-default"
        :data-testid="`action-group-${group.areas[0]}`"
      >
        <UCheckbox
          :model-value="allIn(group)"
          :label="group.label"
          :disabled="allLocked(group)"
          :ui="{ label: 'font-medium' }"
          @update:model-value="toggleGroup(group, !!$event)"
        />
        <div class="flex flex-wrap gap-x-4 gap-y-2 pl-6">
          <UCheckbox
            v-for="item in visible"
            :key="item.action"
            :model-value="has(item.action)"
            :label="item.label"
            :disabled="isLocked(item.action)"
            :description="isLocked(item.action) ? t('team.customRoles.requiredAction') : undefined"
            :data-locked="isLocked(item.action) || undefined"
            :aria-label="`${group.label}: ${item.label}`"
            @update:model-value="toggle(item.action, !!$event)"
          />
        </div>
      </div>
    </template>
  </div>
</template>
