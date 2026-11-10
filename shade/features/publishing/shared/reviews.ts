import * as z from 'zod'
import type { AiChange } from './ai-changes.ts'

/* Review workflows (decision 0012): a writer submits a version for review; a reviewer approves (publishes) or sends it back. */

export const ReviewStatus = z.enum(['pending', 'approved', 'sent-back', 'withdrawn', 'superseded'])
export type ReviewStatus = z.infer<typeof ReviewStatus>

/** The page or entry: `pages` for pages, otherwise the collection's slug. */
const Target = {
  collection: z.string().min(1).max(100),
  id: z.string().min(1).max(100)
}

export const SubmitReviewInput = z.object({ ...Target, note: z.string().trim().max(500).optional() })
export type SubmitReviewInput = z.infer<typeof SubmitReviewInput>

export const ReviewTargetQuery = z.object(Target)
export type ReviewTargetQuery = z.infer<typeof ReviewTargetQuery>

export const ApproveReviewInput = z.object({ comment: z.string().trim().max(1000).optional() })
export type ApproveReviewInput = z.infer<typeof ApproveReviewInput>

export const SendBackReviewInput = z.object({ comment: z.string().trim().refine(value => value.length >= 1, { message: 'Required', params: { key: 'common.errors.required' } }).max(1000) })
export type SendBackReviewInput = z.infer<typeof SendBackReviewInput>

export interface ReviewRequest {
  id: string
  collection: string
  entryId: string
  /** The page's or entry's title now. */
  title: string
  /** The version submitted for review. */
  versionId: string
  /** The version that is live now, if any: what the reviewer compares with. */
  publishedVersionId: string | null
  /** The item was edited after it was submitted: approving publishes the submitted version, not the latest. */
  changedSince: boolean
  status: ReviewStatus
  note: string | null
  comment: string | null
  submittedBy: { id: string, name: string } | null
  reviewedBy: { id: string, name: string } | null
  createdAt: string
  decidedAt: string | null
}

/** What waits for a reviewer: review requests, and the AI's changes nobody reviewed yet (decision 0012). */
export interface ReviewQueue {
  requests: ReviewRequest[]
  aiChanges: AiChange[]
}
