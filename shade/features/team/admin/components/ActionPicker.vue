<script setup lang="ts">
/**
 * Checkboxes for choosing actions, grouped as an admin thinks of them: an area (Pages, Media), each collection, each
 * plugin. Used for a custom role's actions (decision 0010) and an automation token's (decision 0010 point 14).
 */
const props = defineProps<{
  /** The actions that may be chosen. */
  actions: readonly string[]
  /** Actions that stay chosen and can't be taken off: a plugin role's required ones (plugin roles). */
  locked?: readonly string[]
  /** Shows only the actions whose name, or whose group's name, contains this text. */
  search?: string
}>()
const selected = defineModel<string[]>({ required: true })

const nameOf = useActionLabel()
const { t } = useI18n()
const collections = computed(() => useCollections().bySlug)

interface Group {
  key: string
  label: string
  /** The heading it stands under: a collection's own group (Website, Content), so related collections sit together. */
  section: string
  actions: { action: string, label: string }[]
}

/**
 * One group per name (Media, each collection, each plugin), each action named by what it allows (`useActionLabel`).
 * A plugin and its collection that share a name (Forms) are one group, and groups stand under their section.
 */
const groups = computed<Group[]>(() => {
  const map = new Map<string, Group>()
  for (const action of props.actions) {
    const name = nameOf(action)
    const key = name.areaLabel.trim().toLowerCase()
    const collection = name.area.startsWith('collections.') ? collections.value.get(name.area.slice('collections.'.length)) : undefined
    if (!map.has(key)) map.set(key, { key, label: name.areaLabel, section: collection?.admin?.group ?? '', actions: [] })
    map.get(key)!.actions.push({ action, label: name.verbLabel })
  }
  return [...map.values()].sort((a, b) => Number(!!a.section) - Number(!!b.section) || a.section.localeCompare(b.section))
})

/** The groups to show: with a search, only what matches, a group whose own name matches in full. */
const shown = computed<Group[]>(() => {
  const needle = props.search?.trim().toLowerCase()
  if (!needle) return groups.value
  return groups.value.flatMap((group) => {
    if (group.label.toLowerCase().includes(needle)) return [group]
    const actions = group.actions.filter(item => item.label.toLowerCase().includes(needle))
    return actions.length ? [{ ...group, actions }] : []
  })
})
/** The section heading to show above a group: where the section changes. */
const headingOf = (index: number) => (shown.value[index]!.section && shown.value[index]!.section !== shown.value[index - 1]?.section ? shown.value[index]!.section : '')

const isLocked = (action: string) => props.locked?.includes(action) ?? false
const has = (action: string) => isLocked(action) || selected.value.includes(action)
function toggle(action: string, on: boolean) {
  if (isLocked(action)) return
  selected.value = on ? [...new Set([...selected.value, action])] : selected.value.filter(item => item !== action)
}
const allIn = (group: Group) => group.actions.every(item => has(item.action))
const allLocked = (group: Group) => group.actions.every(item => isLocked(item.action))
function toggleGroup(group: Group, on: boolean) {
  const own = new Set(group.actions.map(item => item.action).filter(action => !isLocked(action)))
  selected.value = on ? [...new Set([...selected.value, ...own])] : selected.value.filter(item => !own.has(item))
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p v-if="search?.trim() && !shown.length" class="text-sm text-muted" data-testid="action-picker-empty">
      {{ t('team.customRoles.noActionsFound') }}
    </p>
    <template v-for="(group, index) in shown" :key="group.key">
      <p v-if="headingOf(index)" class="mt-1 text-xs font-medium tracking-wide text-muted uppercase">
        {{ headingOf(index) }}
      </p>
      <section :aria-label="group.label" class="flex flex-col gap-2 rounded-xl p-3 ring ring-default" :data-testid="`action-group-${group.key}`">
        <UCheckbox
          :model-value="allIn(group)"
          :label="group.label"
          :disabled="allLocked(group)"
          :ui="{ label: 'font-medium' }"
          @update:model-value="toggleGroup(group, !!$event)"
        />
        <div class="flex flex-wrap gap-x-4 gap-y-2 pl-6">
          <UCheckbox
            v-for="item in group.actions"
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
      </section>
    </template>
  </div>
</template>
