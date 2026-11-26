<script setup lang="ts">
import type { ContactPanelItem } from '~/utils/patterns'

/**
 * What a plugin keeps about one person, on a contact of the People screen (an admin pattern, decision 0012 point 16;
 * decision 0002 point 24.5): its newest records in rows, a line for the ones not shown, and the way to the plugin's
 * screen. Each item: `key`, `title` (the row's lead: when, a number; `mono` for an id), a `detail` line, a `value` at
 * the end (a total, in tabular figures) and a `status` as a `StatusBadge`. `empty` is said when there are no items,
 * `more` (the screen's own words, such as "and 3 older orders") under them; `to` and `open` are the link and its
 * label. `pending` shows a placeholder and `error` the list's error with a retry (`retry`).
 */
withDefaults(defineProps<{
  items: ContactPanelItem[]
  empty: string
  to: string
  open: string
  more?: string
  pending?: boolean
  error?: unknown
}>(), { more: undefined, pending: false, error: undefined })
const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="flex flex-col gap-3 text-sm" data-testid="contact-panel-list">
    <ListError v-if="error" :error="error" @retry="emit('retry')" />
    <USkeleton v-else-if="pending" class="h-16 w-full" />
    <template v-else>
      <p v-if="!items.length" class="text-muted">
        {{ empty }}
      </p>
      <ul v-else class="flex flex-col divide-y divide-default">
        <li
          v-for="item in items"
          :key="item.key"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
          :data-key="item.key"
        >
          <span :class="item.mono ? 'shrink-0 font-mono text-xs text-muted tabular-nums' : 'font-medium text-highlighted'">{{ item.title }}</span>
          <span class="min-w-0 flex-1 truncate text-muted">{{ item.detail }}</span>
          <StatusBadge v-if="item.status" :label="item.status.label" :tone="item.status.tone" />
          <span v-if="item.value !== undefined" class="shrink-0 font-mono tabular-nums">{{ item.value }}</span>
        </li>
      </ul>
      <p v-if="more" class="text-muted">
        {{ more }}
      </p>
    </template>
    <div>
      <UButton
        size="sm"
        color="primary"
        variant="link"
        trailing-icon="i-lucide-arrow-right"
        class="px-0"
        :to="to"
        :label="open"
      />
    </div>
  </div>
</template>
