import * as z from 'zod'

/*
 * Dashboard layouts (decision 0012 point 22): a list of cards, each with its size and settings. An instance default set by
 * admins, and each team member's own on top of it.
 */

/** The sizes of a card: 4, 6 and 12 columns of a 12-column grid. The same words as a plugin widget's `WIDGET_SIZES`. */
export const DASHBOARD_SIZES = ['small', 'medium', 'wide'] as const

/** At most this many cards in a layout. */
export const MAX_DASHBOARD_CARDS = 24

/** A card's id: `core:<name>` or `<plugin>:<id>`. */
export const DashboardCardId = z.string().max(100).regex(/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/, 'Use <plugin>:<card>, in lowercase letters, digits and dashes')

export const DashboardCard = z.strictObject({
  card: DashboardCardId,
  size: z.enum(DASHBOARD_SIZES),
  settings: z.record(z.string(), z.unknown()).optional()
})
export type DashboardCard = z.infer<typeof DashboardCard>

/** Whose layout: the member's own, or the instance default (admins). */
export const DashboardScope = z.enum(['own', 'default'])
export type DashboardScope = z.infer<typeof DashboardScope>

export const SaveDashboardLayoutInput = z.strictObject({
  cards: z.array(DashboardCard).max(MAX_DASHBOARD_CARDS),
  scope: DashboardScope
})
export type SaveDashboardLayoutInput = z.infer<typeof SaveDashboardLayoutInput>

/** The layout the signed-in member sees. `built-in` has no cards: the admin builds it from the cards it knows. */
export interface DashboardLayoutView {
  cards: DashboardCard[]
  source: 'own' | 'default' | 'built-in'
  /** Whether the instance has a default layout stored. */
  hasDefault: boolean
}

/** How many entries core's card "Edited lately" shows (decision 0012 point 22.1). */
export const EDITED_LATELY_COUNT = 10

/** One entry in core's card "Edited lately": its title, and who changed it last and when. */
export interface EditedEntry {
  collection: string
  id: string
  /** Null when the collection has no title field or the entry no title. */
  title: string | null
  updatedAt: string
  /** Null when nobody is known (the system, or a team member since removed). */
  updatedBy: { id: string, name: string } | null
}
