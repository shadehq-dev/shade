import { h, type VNodeArrayChildren } from 'vue'
import { usePhone } from '../composables/usePhone'

/*
 * A list's table (UTable) on a phone: a column with `meta: wideOnly` shows from `sm` up only, and what it holds goes on
 * a muted second line (`phoneLine`) in a cell that stays. The line is rendered on a phone only, never hidden in the
 * page, so the page holds each value once (for find in page, copying and tests). A phone layout of its own (a column
 * for the whole row) reads `usePhone()`.
 */

/** Column `meta` for a column shown from `sm` up only. */
export const wideOnly = { class: { th: 'hidden sm:table-cell', td: 'hidden sm:table-cell' } }

/** A muted second line in a cell, on a phone only (null from `sm` up). Call it while rendering, as a cell does. */
export function phoneLine(children: string | VNodeArrayChildren, extraClass = '') {
  return usePhone().value ? h('span', { class: `block text-xs text-muted ${extraClass}`.trim() }, children) : null
}
