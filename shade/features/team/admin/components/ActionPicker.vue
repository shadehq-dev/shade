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

const nameOf = useActionLabel()

interface Group {
  key: string
  label: string
  actions: { action: string, label: string }[]
}

/** One group per area (Media, each collection, each plugin), each action named by what it allows (`useActionLabel`). */
const groups = computed<Group[]>(() => {
  const map = new Map<string, Group>()
  for (const action of props.actions) {
    const name = nameOf(action)
    if (!map.has(name.area)) map.set(name.area, { key: name.area, label: name.areaLabel, actions: [] })
    map.get(name.area)!.actions.push({ action, label: name.verbLabel })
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
