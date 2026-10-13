import { Id, ListQuery, Timestamp } from '../../../platform/common'
import * as z from 'zod'
import { ConsentText, GivenConsent } from '../../../features/consent/shared/consent'

export const ContactSubmission = z.object({
  id: Id,
  /** Page the form was on (from the submission's `pageId`), if known. */
  pageId: Id.nullable(),
  /** The form block's id, to tell several forms apart. */
  formBlockId: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  message: z.string(),
  read: z.boolean(),
  /** The consent the visitor gave with it, if the form asked. */
  consent: GivenConsent.nullable(),
  createdAt: Timestamp
})
export type ContactSubmission = z.infer<typeof ContactSubmission>

/** Body posted by the site's form. Untrusted: from anonymous visitors. */
export const SubmitInput = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email().max(254),
  message: z.string().trim().min(1).max(5000),
  pageId: Id.optional(),
  formBlockId: z.string().max(64).optional(),
  /**
   * Honeypot field: people leave it empty, bots fill every input. Accepted here so a bot is not told it was
   * caught; the service drops filled-in submissions quietly.
   */
  website: z.string().max(500).optional(),
  /** Milliseconds the form was open before submit; very fast submissions are bots. */
  elapsedMs: z.number().int().min(0).optional(),
  /** The consent checkbox's text, when the visitor ticked it. */
  consent: ConsentText.optional()
})
export type SubmitInput = z.infer<typeof SubmitInput>

export const ListSubmissionsQuery = ListQuery.extend({
  unreadOnly: z.stringbool().optional()
})
export type ListSubmissionsQuery = z.infer<typeof ListSubmissionsQuery>

export const MarkReadInput = z.object({
  read: z.boolean().default(true)
})
export type MarkReadInput = z.infer<typeof MarkReadInput>
