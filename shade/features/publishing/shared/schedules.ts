import * as z from 'zod'
import { Id } from '../../../kernel/common.ts'

/* Scheduled publishing (decision 0012): publish or unpublish a page or an entry at a time in the site's time zone. */

export const ScheduleAction = z.enum(['publish', 'unpublish'])
export type ScheduleAction = z.infer<typeof ScheduleAction>

export const ScheduleStatus = z.enum(['pending', 'running', 'done', 'failed', 'canceled'])
export type ScheduleStatus = z.infer<typeof ScheduleStatus>

/** What is scheduled: an entry of a collection with drafts (pages too), or a release (decision 0012; publish only). */
export const ScheduleTarget = z.discriminatedUnion('type', [
  z.object({ type: z.literal('entry'), collection: z.string().min(1).max(100), id: z.string().min(1).max(100) }),
  z.object({ type: z.literal('release'), id: Id })
])
export type ScheduleTarget = z.infer<typeof ScheduleTarget>

export const CreateScheduleInput = z.object({
  target: ScheduleTarget,
  action: ScheduleAction,
  /** The day and time in the site's time zone. */
  date: z.iso.date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 09:00')
})
export type CreateScheduleInput = z.infer<typeof CreateScheduleInput>

export const ScheduleQuery = z.object({
  type: z.enum(['entry', 'release']),
  collection: z.string().max(100).optional(),
  id: z.string().min(1).max(100)
})
export type ScheduleQuery = z.infer<typeof ScheduleQuery>

export interface Schedule {
  id: string
  target: ScheduleTarget
  action: ScheduleAction
  /** The instant it runs (ISO). */
  runAt: string
  /** The site's time zone, to show `runAt` in. */
  timeZone: string
  status: ScheduleStatus
  /** Who scheduled it. */
  createdBy: { id: string, name: string } | null
  createdAt: string
  ranAt: string | null
  /** Why it failed or was canceled. */
  error: string | null
  /** The version a publish puts live (null: unpublish, a release, or one scheduled before versions were kept). */
  versionId: string | null
  /** The page or entry was edited after scheduling: those edits are not part of it (only listed per item). */
  hasNewerEdits: boolean
}
