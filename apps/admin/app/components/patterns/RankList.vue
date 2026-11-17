<script setup lang="ts">
import type { RankListItem } from '~/utils/patterns'

/**
 * Ranked values (an admin pattern, decision 0009 point 16): pages, countries, campaigns, highest first as given, each
 * with a bar behind it as long as its share of the first. The bar only repeats the figure beside it, so it is hidden
 * from assistive technology. Each item: `label`, `value`, an optional `detail` line under the label, a `title` on hover
 * (the full text when the label is cut off) and a `key` (the label when missing). `mono` writes the labels in mono
 * (paths, codes); `empty` is said when there are no items. The `label` slot replaces an item's label.
 */
const props = withDefaults(defineProps<{ items: RankListItem[], mono?: boolean, empty?: string }>(), { mono: false, empty: undefined })
defineSlots<{ label?: (props: { item: RankListItem }) => unknown }>()
const { locale } = useI18n()

const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const largest = computed(() => Math.max(0, ...props.items.map(item => item.value)))
</script>

<template>
  <div>
    <ol v-if="items.length" class="flex flex-col gap-1 text-sm">
      <li v-for="item in items" :key="item.key ?? item.label" class="relative flex items-center justify-between gap-3 rounded-md px-2 py-1">
        <span
          class="absolute inset-y-0 start-0 rounded-md bg-elevated"
          :style="{ width: `${shareOf(item.value, largest)}%` }"
          aria-hidden="true"
        />
        <span class="relative flex min-w-0 flex-col" :title="item.title ?? item.label">
          <slot name="label" :item="item">
            <span class="truncate" :class="{ 'font-mono': mono }">{{ item.label }}</span>
            <span v-if="item.detail" class="truncate text-xs text-muted">{{ item.detail }}</span>
          </slot>
        </span>
        <span class="relative shrink-0 font-mono tabular-nums" data-slot="value">{{ number(item.value) }}</span>
      </li>
    </ol>
    <p v-else-if="empty" class="text-sm text-muted">
      {{ empty }}
    </p>
  </div>
</template>
