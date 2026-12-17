/*
 * The one rule for a frontend's build hook (decision 0016), browser-safe: the admin's form, the input schema that saves
 * it and `postWebhook` (`kernel/post-webhook.ts`) that calls it all go by it, so they never disagree. A build hook is an
 * https address, strictly: no plain http, not even the site runner's `/rebuild` (the runner is the website module's
 * build hook, a setting of the module called through `moduleFetch`, never a frontend). Whether an address is inside
 * the server's own network is only known when it is called: `postWebhook` refuses every such address.
 */

import * as z from 'zod'
import { Id, Timestamp } from '../../../../kernel/common.ts'
import { redirectTarget } from '../../../../kernel/webhook-addresses.ts'

/**
 * Why `address` can't be a build hook, or null when it can: `address` when it is no address (or holds a user name or
 * password), `https` when it is not https.
 */
export function buildHookProblem(address: string): 'address' | 'https' | null {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    return 'address'
  }
  if (url.username || url.password) return 'address'
  return url.protocol === 'https:' ? null : 'https'
}

/**
 * What a failed build says when the build hook answered with a redirect (3xx), which is never followed: where it
 * points (scheme and host, `redirectTarget`) and what to do. The admin shows it in Dutch too (`serverMessage`).
 */
export function buildHookRedirectMessage(location: string | null | undefined, hook: string | URL): string {
  const target = redirectTarget(location, hook)
  return target
    ? `The build hook answered with a redirect to ${target}. Update the build hook address to the new one.`
    : 'The build hook answered with a redirect. Update the build hook address to the new one.'
}

/** How a call of a build hook went: `pending` while it is under way, then `sent` or `failed`. */
export const BuildHookStatus = z.enum(['pending', 'sent', 'failed'])
export type BuildHookStatus = z.infer<typeof BuildHookStatus>

/** A build's outcome, as its builder reports it. */
export const BuildReportStatus = z.enum(['succeeded', 'failed'])
export type BuildReportStatus = z.infer<typeof BuildReportStatus>

/** One call of a build hook, from the one delivery log of every build hook, and what its builder reported back. */
export const BuildHookDelivery = z.object({
  id: Id,
  status: BuildHookStatus,
  /** Reasons of every request gathered into this call. */
  reasons: z.array(z.string()),
  responseStatus: z.number().int().nullable(),
  error: z.string().nullable(),
  requestedById: Id.nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
  /** What the builder reported back after building; null while it has not, or for builders that never report. */
  buildStatus: BuildReportStatus.nullable(),
  buildError: z.string().nullable(),
  builtAt: Timestamp.nullable()
})
export type BuildHookDelivery = z.infer<typeof BuildHookDelivery>

/** A builder's report of a build: whether it succeeded, and when it started (calls made before it count). */
export const ReportBuildHookInput = z.object({
  ok: z.boolean(),
  error: z.string().max(2000).optional(),
  startedAt: Timestamp
})
export type ReportBuildHookInput = z.infer<typeof ReportBuildHookInput>
