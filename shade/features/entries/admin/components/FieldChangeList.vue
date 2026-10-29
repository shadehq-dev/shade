<script setup lang="ts">
import type { FieldChange } from '../../shared/diff'

/** What changed between two versions, field by field (`diffEntryData`): the version history and the AI changes review. */
defineProps<{ changes: readonly FieldChange[] }>()
const { t } = useI18n()
const labelOf = (change: FieldChange) => change.labels.join(' › ')
</script>

<template>
  <ul class="flex flex-col gap-2">
    <li v-for="change in changes" :key="change.path.join('.')">
      <span v-if="change.kind === 'field'" class="flex items-start gap-2">
        <UBadge
          color="warning"
          variant="subtle"
          :label="t('entries.changes.changed')"
          class="shrink-0"
        />
        <span class="font-medium">{{ labelOf(change) }}</span>
      </span>
      <template v-else>
        <p v-if="change.labels.length" class="mb-1 font-medium">
          {{ labelOf(change) }}
        </p>
        <TreeChangeList v-if="change.kind === 'tree'" :changes="change.changes" :more="change.more" />
        <BlockChangeList v-else :changes="change.changes" />
      </template>
    </li>
  </ul>
</template>
