import type { ServiceContext } from '../../../platform/context'
import type { Paginated } from '../../../platform/common'
import type { ContactSubmission, ListSubmissionsQuery, MarkReadInput, SubmitInput } from '../shared/schema'

export interface SubmitMeta {
  ip: string | null
}

/**
 * Stores a visitor's submission. **Public**: `ctx.actor` is null, so there is no permission check —
 * the checks below are the protection.
 * - Validate with `SubmitInput`. Honeypot `website` non-empty or `elapsedMs` < 3000 → pretend success
 *   (return without storing; never tell bots they were caught).
 * - Rate limiting is the route's `rateLimit` option (5 per IP per 10 minutes); no counting here.
 * - `pageId`, when given, must be a published page containing a `contact-form.form` block with `formBlockId`
 *   (otherwise store null for both — do not fail the visitor).
 * - Store `ipHash = sha256(appSecret + ip)` only, never the raw IP.
 * - Audit `contact-form.submit` with actor null and `via: 'api'`; no message content in meta (personal data).
 * - After commit: `sendNotificationEmail` (errors logged, never surfaced to the visitor).
 */
export async function submit(_ctx: ServiceContext, _input: SubmitInput, _meta: SubmitMeta): Promise<{ ok: true }> {
  // TODO(07-plugins)
  throw new Error('Not implemented')
}

/**
 * Inbox listing, newest first.
 * - Permission: `contact-form.submissions.read`.
 * - `search` matches name, email and message (ILIKE); `unreadOnly`. Paginate.
 */
export async function listSubmissions(
  _ctx: ServiceContext,
  _query: ListSubmissionsQuery
): Promise<Paginated<ContactSubmission>> {
  // TODO(07-plugins)
  throw new Error('Not implemented')
}

/**
 * Marks a submission read or unread.
 * - Permission: `contact-form.submissions.manage`. NOT_FOUND.
 * - Set `read_by` = actor when marking read, null when unread. Audit `contact-form.submissions.manage`.
 */
export async function markRead(_ctx: ServiceContext, _id: string, _input: MarkReadInput): Promise<ContactSubmission> {
  // TODO(07-plugins)
  throw new Error('Not implemented')
}

/** Number of unread submissions, for the sidebar badge. Permission: `contact-form.submissions.read`. */
export async function countUnread(_ctx: ServiceContext): Promise<{ count: number }> {
  // TODO(07-plugins)
  throw new Error('Not implemented')
}
