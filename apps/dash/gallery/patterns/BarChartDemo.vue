<script setup lang="ts">
import type { BarChartItem } from '~/utils/patterns'

/** `BarChart`: 30 days with a second column in its table, the small size without a table, and every bar zero. */
const { t, locale } = useI18n()
const day = (index: number) => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.UTC(2026, 9, 20 + index))
// A fixed shape (no randomness), so the screenshots compare.
const items = computed<BarChartItem[]>(() => Array.from({ length: 30 }, (_, index) => {
  const views = Math.round(120 + 80 * Math.sin(index / 3) + (index % 7 === 5 ? 140 : 0) + index * 4)
  return { key: String(index), label: day(index), value: views, more: { visitors: Math.round(views * 0.42) } }
}))
const zeros = computed(() => items.value.slice(0, 14).map(item => ({ ...item, value: 0 })))
</script>

<template>
  <div class="flex flex-col gap-8">
    <BarChart
      :items="items"
      :caption="t('gallery.patterns.barChart.caption')"
      :label-header="t('gallery.patterns.barChart.day')"
      :value-header="t('gallery.patterns.barChart.views')"
      :columns="[{ key: 'visitors', label: t('gallery.patterns.barChart.visitors') }]"
    />
    <div class="grid gap-6 md:grid-cols-2">
      <BarChart
        :items="items.slice(-7)"
        size="sm"
        :table="false"
        :caption="t('gallery.patterns.barChart.caption')"
        :label-header="t('gallery.patterns.barChart.day')"
        :value-header="t('gallery.patterns.barChart.views')"
      />
      <BarChart
        :items="zeros"
        size="sm"
        :caption="t('gallery.patterns.barChart.caption')"
        :label-header="t('gallery.patterns.barChart.day')"
        :value-header="t('gallery.patterns.barChart.views')"
      />
    </div>
  </div>
</template>
