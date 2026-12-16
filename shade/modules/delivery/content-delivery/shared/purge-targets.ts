import * as z from 'zod'
import { Id } from '../../../../kernel/common.ts'
import { buildHookProblem } from './build-hooks.ts'

/*
 * Purging frontends' HTTP caches (decision 0016 point 11): a purge target is a cache (a CDN, a reverse proxy) in front of
 * something SHADE serves. Admins add one under Settings › frontends with a name, what it is in front of, a driver,
 * the driver's settings and a token; SHADE purges it when what is behind it changed.
 */

/**
 * What a purge target is in front of, each with its own moment (point 11.2):
 * - `site`: SHADE's own site, purged after its builder reports a build `succeeded`;
 * - `frontend`: another frontend, purged when the rebuild burst fires (no build hook) or after its builder reports
 *   a build `succeeded` (with one);
 * - `api`: the API's public role, the tag `shade-routes` purged when the burst fires;
 * - `media`: the media files' address (`STORAGE_PUBLIC_BASE_URL`), a deleted file's address purged by URL.
 */
export const PURGE_FRONTS = ['site', 'frontend', 'api', 'media'] as const
export type PurgeFront = typeof PURGE_FRONTS[number]

/**
 * The drivers (point 11.5): Cloudflare by zone and a signed purge webhook first (Dimitri, 14 November 2026), Fastly by
 * service and Netlify by site before the first release (Dimitri, 15 November 2026).
 */
export const PURGE_DRIVERS = ['cloudflare', 'fastly', 'netlify', 'webhook'] as const
export type PurgeDriverName = typeof PURGE_DRIVERS[number]

/** The tag SHADE puts on every cacheable module answer (`Cache-Tag` and `Surrogate-Key`), purged for an `api` target. */
export const ROUTES_CACHE_TAG = 'shade-routes'
/** The tag "Send test purge" purges: nothing carries it, so a test clears nothing. */
export const TEST_CACHE_TAG = 'shade-purge-test'

/**
 * Why a purge failed, kept on the target (`lastPurge.error`) and said in the admin's language:
 * - `token`: the CDN refused the token (401, 403);
 * - `rejected`: the CDN refused the request (another 4xx: a wrong zone);
 * - `limited`: the CDN's own rate limit (429);
 * - `answered`: another answer (5xx), with its status;
 * - `redirect`: a redirect, never followed;
 * - `internal`: the address points into the server's own network;
 * - `unreachable`, `timeout`: no answer;
 * - `paused`: the host failed too often lately, so nothing was sent (its breaker, decision 0018 point 13);
 * - `secret`: the stored token can't be read (APP_SECRET changed): add the target again;
 * - `host`: "everything" was asked for, but no address could be worked out to clear it on (the Site URL, frontend or media address is not an address).
 */
export const PURGE_ERRORS = ['token', 'rejected', 'limited', 'answered', 'redirect', 'internal', 'unreachable', 'timeout', 'paused', 'secret', 'host'] as const
export type PurgeError = typeof PURGE_ERRORS[number]

export interface PurgeOutcome {
  at: string
  ok: boolean
  error: PurgeError | null
  /** The CDN's answer's status, when there was one. */
  status: number | null
}

export interface PurgeTarget {
  id: string
  name: string
  fronts: PurgeFront
  /** The frontend it is in front of (`fronts: 'frontend'`), else null. */
  frontendId: string | null
  driver: PurgeDriverName
  /** The CDN's id of what is purged: Cloudflare's zone, Fastly's service or Netlify's site (else null). */
  cdnId: string | null
  /** The purge webhook's https address (else null). */
  url: string | null
  /** Whether a token (a CDN's) or signing secret (webhook) is saved; the token itself is never returned. */
  tokenSaved: boolean
  /** Whether a purge waits (bursts merged into it, at most one a minute). */
  waiting: boolean
  lastPurge: PurgeOutcome | null
  createdAt: string
}

/** A new target; a purge webhook's signing secret is given back this once (as the Webhooks screen does), never again. */
export interface PurgeTargetCreated {
  target: PurgeTarget
  secret: string | null
}

/** What the settings screen reads: the targets, and whether this request came through a CDN (the "no purge" warning). */
export interface PurgeTargetList {
  targets: PurgeTarget[]
  /** The admin's own request came through a CDN (its headers say so): with no target, the screen warns. */
  cdnLikely: boolean
}

/** The CDNs whose target takes an id and an API token (the webhook takes an address instead). */
export type CdnDriverName = Exclude<PurgeDriverName, 'webhook'>
export const isCdnDriver = (driver: PurgeDriverName): driver is CdnDriverName => driver !== 'webhook'

/**
 * Each CDN's id of what is purged, and the error key when it doesn't look like one:
 * - Cloudflare's zone id: 32 hexadecimal characters (the zone's Overview page, "API"), kept in lower case;
 * - Fastly's service id: letters and digits, case kept (the service's page in Fastly, beside its name);
 * - Netlify's site id, which Netlify now labels Project ID: a UUID (Project configuration › General › Project
 *   details), kept in lower case. Not the site's name, which can change.
 */
const CDN_IDS: Record<CdnDriverName, { pattern: RegExp, lower: boolean, message: string, key: string }> = {
  cloudflare: { pattern: /^[0-9a-f]{32}$/, lower: true, message: 'A zone id is 32 characters, 0-9 and a-f', key: 'contentDelivery.errors.zoneId' },
  fastly: { pattern: /^[A-Za-z0-9]{16,32}$/, lower: false, message: 'A service ID is 16 to 32 letters and digits', key: 'contentDelivery.errors.serviceId' },
  netlify: { pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, lower: true, message: 'A project ID looks like 3970e0fe-8564-4903-9a55-c5f8de49fb8b', key: 'contentDelivery.errors.siteId' }
}

const required = { message: 'Required', params: { key: 'common.errors.required' } }

/**
 * A new purge target. A CDN takes its id of what is purged (Cloudflare's zone, Fastly's service, Netlify's site) and an
 * API token, the narrowest the CDN has, sealed with the vault and never returned; the purge webhook takes an https
 * address (the build hooks' rule, checked again when it is called) and gets a signing secret from SHADE.
 */
export const PurgeTargetInput = z.object({
  name: z.string().trim().refine(value => value.length >= 1, required).max(80),
  fronts: z.enum(PURGE_FRONTS),
  frontendId: Id.nullable().default(null),
  driver: z.enum(PURGE_DRIVERS),
  cdnId: z.string().trim().max(64).nullable().default(null),
  token: z.string().trim().max(400).nullable().default(null),
  url: z.string().trim().max(2000).nullable().default(null)
}).superRefine((value, issues) => {
  const issue = (path: string, message: string, key: string) => issues.addIssue({ code: 'custom', path: [path], message, params: { key } })
  if (value.fronts === 'frontend' && !value.frontendId) issue('frontendId', 'Choose the frontend', 'contentDelivery.errors.purgeFrontend')
  if (isCdnDriver(value.driver)) {
    const id = CDN_IDS[value.driver]
    const given = id.lower ? value.cdnId?.toLowerCase() : value.cdnId
    if (!given || !id.pattern.test(given)) issue('cdnId', id.message, id.key)
    if (!value.token || value.token.length < 20) issue('token', 'Paste the API token', 'contentDelivery.errors.purgeToken')
  } else if (!value.url || buildHookProblem(value.url) !== null) {
    issue('url', 'A purge webhook must start with https://', 'contentDelivery.errors.purgeWebhookHttps')
  }
}).transform(value => (isCdnDriver(value.driver) && CDN_IDS[value.driver].lower && value.cdnId ? { ...value, cdnId: value.cdnId.toLowerCase() } : value))
export type PurgeTargetInput = z.infer<typeof PurgeTargetInput>

/** A builder's report on a core frontend's build (decision 0016 point 11.2), as the website module's builder sends it. */
export const ReportFrontendBuildInput = z.object({
  ok: z.boolean(),
  error: z.string().max(2000).optional()
})
export type ReportFrontendBuildInput = z.infer<typeof ReportFrontendBuildInput>
