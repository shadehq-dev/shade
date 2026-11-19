<script setup lang="ts">
import type { PluginEntrySlotProps } from '@shadestack/core/schema'

/**
 * The entry editor's plugin slots (E4 point 3; experimental): `entry-action`, next to Publish, or `entry-chip`, in the
 * status row. The plugins' components for this collection (the ones each names, or every collection with drafts) that
 * this editor may see, each in its own error boundary (PluginPart). Each gets the entry to read, whether the editor may
 * publish it and whether it has unsaved changes; what it changes goes through the API with the editor's own rights,
 * and it emits `changed` so the editor loads the entry again.
 */
const props = defineProps<{
  kind: 'entry-action' | 'entry-chip'
  collection: string
  drafts: boolean
  entry: PluginEntrySlotProps['entry']
  canPublish: boolean
  dirty: boolean
}>()
const emit = defineEmits<{ changed: [] }>()

const { entryActionsFor, entryChipsFor } = usePluginParts()
const of = () => ({ slug: props.collection, drafts: props.drafts })
const actions = entryActionsFor(of)
const chips = entryChipsFor(of)
const slots = computed(() => (props.kind === 'entry-action' ? actions.value : chips.value))
// Read-only all the way down: a slot that writes to it changes nothing (and Vue says so in development).
const entry = computed(() => readonly(props.entry))
</script>

<template>
  <PluginPart
    v-for="slot in slots"
    :key="`${slot.plugin}/${slot.id}`"
    :part="slot"
    compact
    :attrs="{ entry, collection, canPublish, dirty, onChanged: () => emit('changed') }"
  />
</template>
