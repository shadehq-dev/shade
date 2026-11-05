<script setup lang="ts">
/**
 * Checkboxes for choosing actions, grouped as an admin thinks of them: an area (Pages, Media), each collection, each
 * plugin. Used for a custom role's actions (decision 0006) and an automation token's (decision 0006 point 12).
 */
const props = defineProps<{
  /** The actions that may be chosen. */
  actions: readonly string[]
}>()
const selected = defineModel<string[]>({ required: true })

const { t, te } = useI18n()
const collections = computed(() => useCollections().bySlug)

interface Group {
  key: string
  label: string
  actions: { action: string, label: string }[]
}

const verbLabel = (verb: string) => (te(`team.customRoles.verbs.${verb}`) ? t(`team.customRoles.verbs.${verb}`) : verb)

const groups = computed<Group[]>(() => {
  const map = new Map<string, Group>()
  for (const action of props.actions) {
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
      label = te(`team.customRoles.areas.${key}`) ? t(`team.customRoles.areas.${key}`) : key
      verb = parts.slice(1).join('.')
    }
    if (!map.has(key)) map.set(key, { key, label, actions: [] })
    map.get(key)!.actions.push({ action, label: verbLabel(verb) })
  }
  return [...map.values()]
})

const has = (action: string) => selected.value.includes(action)
function toggle(action: string, on: boolean) {
  selected.value = on ? [...new Set([...selected.value, action])] : selected.value.filter(item => item !== action)
}
const allIn = (group: Group) => group.actions.every(item => has(item.action))
function toggleGroup(group: Group, on: boolean) {
  const own = new Set(group.actions.map(item => item.action))
  selected.value = on ? [...new Set([...selected.value, ...own])] : selected.value.filter(item => !own.has(item))
}
</script>

<template>
  <div class="flex flex-col gap-3">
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
  </div>
</template>
