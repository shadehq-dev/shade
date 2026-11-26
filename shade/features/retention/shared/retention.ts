import * as z from 'zod'

/*
 * Retention (decision 0017): personal data is deleted automatically once it is older than a period per kind of
 * data. Core and plugins each register their kinds with a default and a minimum; admins can change the periods in
 * Settings.
 */

/** Days to keep a kind of data: at least one day, at most a hundred years. */
export const RetentionDays = z.number().int().min(1).max(36_500)

/** A change of periods, by kind key. Keys that are not sent keep their period. */
export const UpdateRetentionInput = z.object({ days: z.record(z.string().max(100), RetentionDays) })
export type UpdateRetentionInput = z.infer<typeof UpdateRetentionInput>

/** One kind of data as the admin shows it. */
export interface RetentionKindView {
  key: string
  /** The plugin whose kind it is; none for SHADE's own. */
  plugin?: string
  /** Admin translation key of the kind's name. */
  label: string
  /** Admin translation key of what the period counts from; optional. */
  help?: string
  days: number
  defaultDays: number
  minDays: number
  /** The period is fixed (shown, not editable). */
  fixed: boolean
}

export interface RetentionOverview {
  kinds: RetentionKindView[]
}
