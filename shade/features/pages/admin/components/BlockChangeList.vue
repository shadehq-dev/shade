<script setup lang="ts">
import type { BlockChange } from '../../../../blocks/tree/diff'

/**
 * Block changes as a list: a badge (added, removed, moved, changed) and the block's label, with the names of the
 * changed fields. Used by the version history and the AI change review. Block definitions must be loaded by the
 * caller (`useBlockDefinitions().load()`); until then, block types show as their raw names.
 */
defineProps<{
  changes: BlockChange[]
}>()

const { t } = useI18n()
const { byType } = useBlockDefinitions()

const kindColor = (change: BlockChange) => ({ added: 'success', removed: 'error', moved: 'neutral', changed: 'warning' } as const)[change.kind]
const blockLabel = (change: BlockChange) => byType.value.get(change.block.type)?.label ?? change.block.type
function propLabels(change: BlockChange): string {
  if (change.kind !== 'changed') return ''
  const fields = byType.value.get(change.block.type)?.fields ?? []
  const names = change.props.map(name => fields.find(field => field.name === name)?.label ?? name)
  return [...names, ...(change.variant ? [t('pages.changes.style')] : [])].join(', ')
}
</script>

<template>
  <ul class="flex flex-col gap-2">
    <li v-for="(change, index) in changes" :key="`${change.kind}-${change.block.id}-${index}`" class="flex items-start gap-2 text-sm">
      <UBadge
        :color="kindColor(change)"
        variant="subtle"
        :label="t(`pages.changes.${change.kind}`)"
        class="shrink-0"
      />
      <span>
        <span class="font-medium">{{ blockLabel(change) }}</span>
        <span v-if="change.kind === 'changed'" class="text-muted"> · {{ propLabels(change) }}</span>
      </span>
    </li>
  </ul>
</template>
