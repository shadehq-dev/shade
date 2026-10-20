<script setup lang="ts">
import type { PluginPanelProps } from '@shadestack/core/schema'

/**
 * The entry editor's panel area (decision 0056): the plugins' panels for this collection that this editor may see,
 * each in its own error boundary (PluginPart). A panel gets the entry to read, never to change: what it changes goes
 * through the API with the editor's own rights, and it emits `changed` so the editor loads the entry again.
 */
const props = defineProps<{
  collection: string
  entry: PluginPanelProps['entry']
}>()
const emit = defineEmits<{ changed: [] }>()

const { t, te } = useI18n()
const { panelsFor } = usePluginParts()
const panels = panelsFor(() => props.collection)
// Read-only all the way down: a panel that writes to it changes nothing (and Vue says so in development).
const entry = computed(() => readonly(props.entry))
</script>

<template>
  <aside v-if="panels.length" class="flex flex-col gap-4" data-testid="entry-panels">
    <UPageCard
      v-for="panel in panels"
      :key="`${panel.plugin}/${panel.id}`"
      :title="te(panel.label) ? t(panel.label) : panel.label"
      variant="subtle"
      :data-testid="`panel-${panel.plugin}-${panel.id}`"
    >
      <PluginPart :part="panel" :attrs="{ entry, collection, onChanged: () => emit('changed') }" />
    </UPageCard>
  </aside>
</template>
