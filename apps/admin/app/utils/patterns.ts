/*
 * The figures behind the admin patterns (plan admin-patterns, AP1): a stat's change on the period before
 * (`StatCard`), a bar's length (`RankList`, `BarChart`) and a chart's text summary (`BarChart`).
 */

/** A stat's change on the period before: up or down by a whole percentage, the same, or `new` after a period of none. */
export type StatChange = { direction: 'up' | 'down' | 'same', percent: number } | { direction: 'new' }

/** The change from `previous` to `value`, or null without a period before to compare with. */
export function statChange(value: number, previous: number | null | undefined): StatChange | null {
  if (previous === null || previous === undefined) return null
  if (value === previous) return { direction: 'same', percent: 0 }
  if (previous === 0) return { direction: 'new' }
  // At least 1: a rise or fall never reads as "0 %".
  const percent = Math.max(1, Math.round(Math.abs(value - previous) / previous * 100))
  return { direction: value > previous ? 'up' : 'down', percent }
}

/** A bar's length in percent of the largest value: 0 for nothing, else at least 2, so a small value still shows. */
export function shareOf(value: number, largest: number): number {
  if (value <= 0 || largest <= 0) return 0
  return Math.max(2, Math.round(value / largest * 100))
}

/** A chart's total and its highest bar (the first of equals), or no highest when every value is 0. */
export function barsSummary<T extends { label: string, value: number }>(items: T[]): { total: number, highest: { label: string, value: number } | null } {
  let highest: T | null = null
  let total = 0
  for (const item of items) {
    total += item.value
    if (item.value > 0 && (!highest || item.value > highest.value)) highest = item
  }
  return { total, highest: highest ? { label: highest.label, value: highest.value } : null }
}

/**
 * An item of a `RankList`: `label`, `value`, an optional `detail` line under the label, a `title` on hover and a `key`
 * (the label when missing).
 */
export interface RankListItem {
  key?: string
  label: string
  value: number
  detail?: string
  title?: string
}

/**
 * A bar of a `BarChart`: its `label` (a day, a month), its `value`, and the figures its table shows beside the value,
 * by the keys of the chart's `columns`.
 */
export interface BarChartItem {
  key: string
  label: string
  value: number
  more?: Record<string, number>
}
