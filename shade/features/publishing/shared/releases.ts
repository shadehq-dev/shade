import * as z from 'zod'

/* Releases (decision 0012): pages and entries that go live together, now or at a set time, all or nothing. */

export const ReleaseStatus = z.enum(['open', 'published'])
export type ReleaseStatus = z.infer<typeof ReleaseStatus>

export const ReleaseEntryAction = z.enum(['publish', 'unpublish'])
export type ReleaseEntryAction = z.infer<typeof ReleaseEntryAction>

export const CreateReleaseInput = z.object({
  name: z.string().trim().refine(value => value.length >= 1, { message: 'Required', params: { key: 'common.errors.required' } }).max(120),
  description: z.string().trim().max(1000).default('')
})
export type CreateReleaseInput = z.infer<typeof CreateReleaseInput>

export const UpdateReleaseInput = CreateReleaseInput
export type UpdateReleaseInput = z.infer<typeof UpdateReleaseInput>

export const ReleaseListQuery = z.object({ status: ReleaseStatus.optional() })
export type ReleaseListQuery = z.infer<typeof ReleaseListQuery>

/** A page (`collection: 'pages'`) or an entry of a collection with drafts. */
export const ReleaseTarget = z.object({
  collection: z.string().min(1).max(100),
  id: z.string().min(1).max(100)
})
export type ReleaseTarget = z.infer<typeof ReleaseTarget>

export const AddToReleaseInput = ReleaseTarget.extend({ action: ReleaseEntryAction.default('publish') })
export type AddToReleaseInput = z.infer<typeof AddToReleaseInput>

export const PublishReleaseInput = z.object({ note: z.string().trim().max(500).optional() })
export type PublishReleaseInput = z.infer<typeof PublishReleaseInput>

export interface ReleaseEntry {
  id: string
  collection: string
  entryId: string
  /** Empty when the page or entry was deleted. */
  title: string
  action: ReleaseEntryAction
  /** The item's state now: `draft`, `published`, or `missing` when it was deleted. */
  status: 'draft' | 'published' | 'missing'
  /** Whether its latest version differs from the live one (for `publish`: there is something to publish). */
  hasUnpublishedChanges: boolean
  /** The version a publish puts live (null: unpublish, or added before versions were kept). */
  versionId: string | null
  /** The page or entry was edited after it was added: those edits are not part of the release. */
  hasNewerEdits: boolean
  addedBy: { id: string, name: string } | null
  addedAt: string
}

export interface Release {
  id: string
  name: string
  description: string
  status: ReleaseStatus
  itemCount: number
  /** The pending scheduled publish, if any (decision 0012). */
  scheduledAt: string | null
  scheduleId: string | null
  /** Why the last attempt to publish failed; cleared when it is published. */
  error: string | null
  createdBy: { id: string, name: string } | null
  createdAt: string
  publishedBy: { id: string, name: string } | null
  publishedAt: string | null
}

export interface ReleaseWithItems extends Release {
  items: ReleaseEntry[]
}

/** The open release a page or entry is in, for its editor. */
export interface ReleaseMembership {
  release: { id: string, name: string, scheduledAt: string | null }
  item: { id: string, action: ReleaseEntryAction }
}
