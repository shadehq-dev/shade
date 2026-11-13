<script setup lang="ts">
import type { ChangeText, ValueChange } from '../../shared/diff'

/**
 * A json field's changes as a list, as the plugin checking the field describes them (its check's `changes`): a badge
 * (added, removed, moved, changed), what changed (`label`) with a few of its words, and what changed in it. Used by the
 * version history, the reviews and the AI changes, with `more` saying how many were left out and the plugin's `note`
 * under them.
 */
defineProps<{
  changes: readonly ValueChange[]
  more?: number
  note?: ChangeText
}>()

const { t } = useI18n()

const kindColor = (change: ValueChange) => ({ added: 'success', removed: 'error', moved: 'neutral', changed: 'warning' } as const)[change.kind]
/** A plugin's text, by its key when the admin has it (decision 0004 point 19). */
const say = (text: ChangeText) => keyedServerMessage(text.message, text)
const detailsOf = (change: ValueChange) => [...new Set((change.details ?? []).map(say))].join(', ')
</script>

<template>
  <div class="flex flex-col gap-2" data-testid="value-changes">
    <ul class="flex flex-col gap-2">
      <li v-for="(change, index) in changes" :key="index" class="flex items-start gap-2 text-sm">
        <UBadge
          :color="kindColor(change)"
          variant="subtle"
          :label="t(`entries.changes.${change.kind}`)"
          class="shrink-0"
        />
        <span class="min-w-0">
          <span class="font-medium">{{ say(change.label) }}</span>
          <span v-if="change.excerpt" class="text-muted"> “{{ change.excerpt }}”</span>
          <span v-if="change.details?.length" class="text-muted"> · {{ detailsOf(change) }}</span>
        </span>
      </li>
    </ul>
    <p v-if="more" class="text-sm text-muted">
      {{ t('entries.changes.more', { count: more }) }}
    </p>
    <p v-if="note" class="text-xs text-muted">
      {{ say(note) }}
    </p>
  </div>
</template>
