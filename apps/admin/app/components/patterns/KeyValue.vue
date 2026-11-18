<script setup lang="ts">
import type { KeyValueItem } from '~/utils/patterns'

/**
 * Label and value rows (an admin pattern, decision 0009 point 16): an order's facts, a booking's details. Each item:
 * `key`, `label`, `value`, `mono` for codes and ids. A row without a value is left out, so a screen passes every fact
 * and only those it has show. A slot named by an item's `key` draws its value (a badge, a link) and keeps the row.
 */
const props = defineProps<{ items: KeyValueItem[] }>()
const slots = useSlots()
const rows = computed(() => shownRows(props.items, key => !!slots[key]))
</script>

<template>
  <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
    <template v-for="item in rows" :key="item.key">
      <dt class="text-muted" :data-key="item.key">
        {{ item.label }}
      </dt>
      <dd class="min-w-0 break-words" :class="{ 'font-mono': item.mono }" :data-key="item.key">
        <slot :name="item.key" :item="item">
          {{ item.value }}
        </slot>
      </dd>
    </template>
  </dl>
</template>
