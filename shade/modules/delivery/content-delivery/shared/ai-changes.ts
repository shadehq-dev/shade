import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../../kernel/common.ts'

/*
 * Versions the AI wrote (decision editorial:0001 point 10): any collection's, listed on the "AI changes" page, published by a
 * person from there or reverted by restoring the version before.
 */

/** A version of an entry written through MCP, for the "AI changes" page. */
export const AiChange = z.object({
  versionId: Id,
  /** The collection of the changed entry: `pages`, `posts`, a module's (decision editorial:0001 point 10). */
  collection: z.string(),
  entryId: Id,
  /** The entry's title (its title field). */
  title: z.string(),
  /** The title is the collection's plain label (a singleton has no title of its own): the admin shows the label in its own language. */
  titleFromLabel: z.boolean(),
  authorId: Id.nullable(),
  authorName: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: Timestamp,
  /** Still the entry's latest version (nothing saved on top of it). */
  isLatest: z.boolean(),
  isPublished: z.boolean(),
  /** Version before this one, for the diff and revert; null for an entry the AI created. */
  previousVersionId: Id.nullable()
})
export type AiChange = z.infer<typeof AiChange>

export const AiChangeQuery = ListQuery.extend({
  /** Only this collection's changes. */
  collection: z.string().max(64).optional(),
  entryId: Id.optional(),
  /** Only versions nobody reviewed yet: still the latest, and not published. */
  pendingOnly: z.stringbool().optional()
})

/** Which change to revert: the version, and its collection. */
export const RevertAiChangeQuery = z.object({ collection: z.string().max(64) })
export type AiChangeQuery = z.infer<typeof AiChangeQuery>
