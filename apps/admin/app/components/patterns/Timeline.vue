<script setup lang="ts">
import type { TimelineItem } from '~/utils/patterns'

/**
 * What happened, when, and by whom or what (an admin pattern, decision 0012 point 16): an order's history, a delivery's
 * attempts, a build's steps, in the order given (oldest first reads as a story). Each item: `key`, `title`, `at` (an
 * ISO time, shown in full in the site's time zone; an entry without one says nothing of when), `by`, a `detail` line
 * and a `tone` for its dot. `empty` is said when there are no items; the `detail` slot replaces an item's detail line.
 */
withDefaults(defineProps<{ items: TimelineItem[], empty?: string }>(), { empty: undefined })
defineSlots<{ detail?: (props: { item: TimelineItem }) => unknown }>()

const dotOf = (item: TimelineItem) => TONE_DOT[item.tone ?? 'neutral']
</script>

<template>
  <div>
    <ol v-if="items.length" class="flex flex-col text-sm">
      <li
        v-for="(item, index) in items"
        :key="item.key"
        class="relative flex gap-3 pb-4 last:pb-0"
        :data-key="item.key"
      >
        <span
          v-if="index < items.length - 1"
          class="absolute start-[0.3125rem] top-4 bottom-0 w-px bg-(--ui-border)"
          aria-hidden="true"
        />
        <span class="relative mt-1.5 size-2.5 shrink-0 rounded-full border" :class="dotOf(item)" aria-hidden="true" />
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <p class="font-medium text-highlighted">
            {{ item.title }}
          </p>
          <p v-if="item.at || item.by" class="text-xs text-muted">
            <time v-if="item.at" :datetime="item.at">{{ formatDate(item.at) }}</time>
            <template v-if="item.at && item.by">
              ·
            </template>
            <span v-if="item.by">{{ item.by }}</span>
          </p>
          <slot name="detail" :item="item">
            <p v-if="item.detail" class="text-muted">
              {{ item.detail }}
            </p>
          </slot>
        </div>
      </li>
    </ol>
    <p v-else-if="empty" class="text-sm text-muted">
      {{ empty }}
    </p>
  </div>
</template>
