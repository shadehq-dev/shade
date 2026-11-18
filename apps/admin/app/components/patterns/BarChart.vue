<script setup lang="ts">
import type { BarChartItem } from '~/utils/patterns'

/**
 * Bars in one colour, oldest on the left (an admin pattern, decision 0009 point 16): page views per day, sends per
 * month. A chart alone keeps its figures from a keyboard and a screen reader, so it always says them in a line of text
 * (the total and the highest bar) and, unless `table` is false (a dashboard widget that links to the full report), in a
 * table behind "Show as a table". `caption` names the chart and its table; `labelHeader` and `valueHeader` head the
 * table's first two columns; `columns` adds a column per figure of an item's `more` (visitors beside page views).
 * `size`: `md` (a page) or `sm` (a widget).
 */
const props = withDefaults(defineProps<{
  items: BarChartItem[]
  caption: string
  labelHeader: string
  valueHeader: string
  columns?: { key: string, label: string }[]
  table?: boolean
  size?: 'sm' | 'md'
}>(), { columns: () => [], table: true, size: 'md' })
const { t, locale } = useI18n()

const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const largest = computed(() => Math.max(0, ...props.items.map(item => item.value)))
const summary = computed(() => {
  const { total, highest } = barsSummary(props.items)
  return highest
    ? t('common.patterns.barChart.summary', { total: number(total), label: highest.label, value: number(highest.value) })
    : t('common.patterns.barChart.none')
})
const hover = (item: BarChartItem) => [
  `${item.label}: ${number(item.value)} ${props.valueHeader}`,
  ...props.columns.map(column => `${number(item.more?.[column.key] ?? 0)} ${column.label}`)
].join(', ')
const heights = { sm: 'h-28', md: 'h-40' } as const
</script>

<template>
  <div class="flex flex-col gap-1">
    <div
      class="flex items-end gap-px rounded-md border border-default p-2"
      :class="heights[size]"
      role="img"
      :aria-label="`${caption}. ${summary}`"
    >
      <div
        v-for="item in items"
        :key="item.key"
        class="flex-1 rounded-t-sm bg-inverted/80"
        :style="{ height: `${shareOf(item.value, largest)}%` }"
        :title="hover(item)"
      />
    </div>
    <div v-if="items.length" class="flex justify-between font-mono text-xs text-muted" aria-hidden="true">
      <span>{{ items[0]!.label }}</span>
      <span>{{ items[items.length - 1]!.label }}</span>
    </div>
    <p class="text-xs text-muted" data-slot="summary">
      {{ summary }}
    </p>
    <details v-if="table && items.length" class="text-sm">
      <summary class="cursor-pointer text-muted">
        {{ t('common.patterns.barChart.showTable') }}
      </summary>
      <div class="mt-2 max-h-80 overflow-y-auto">
        <table class="w-full text-sm">
          <caption class="sr-only">
            {{ caption }}
          </caption>
          <thead class="text-left text-muted">
            <tr>
              <th scope="col" class="py-1 font-normal">
                {{ labelHeader }}
              </th>
              <th scope="col" class="w-24 py-1 text-right font-normal">
                {{ valueHeader }}
              </th>
              <th
                v-for="column in columns"
                :key="column.key"
                scope="col"
                class="w-24 py-1 text-right font-normal"
              >
                {{ column.label }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.key" class="border-t border-default">
              <th scope="row" class="py-1 text-left font-normal">
                {{ item.label }}
              </th>
              <td class="py-1 text-right font-mono tabular-nums">
                {{ number(item.value) }}
              </td>
              <td v-for="column in columns" :key="column.key" class="py-1 text-right font-mono tabular-nums">
                {{ number(item.more?.[column.key] ?? 0) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
  </div>
</template>
