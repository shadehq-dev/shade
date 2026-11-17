import * as z from 'zod'
import { ListQuery } from '../../../kernel/common.ts'

/*
 * The error log and security alerts (decision 0019): browser-safe types and input schemas, for the API, the admin's
 * Errors screen and the site's error reports.
 */

/**
 * Where an error happened: the API (a 500, an unhandled rejection), a plugin's hook, a background job, a plugin that
 * could not load (`plugin:<name>`), an untrusted plugin's sandbox, or a site's browser.
 */
export type ErrorSource = 'api' | 'hook' | 'job' | 'sandbox' | 'site' | `plugin:${string}`

/** Who wrote an error's sample: SHADE's own code, or a browser (decision 0019). */
export type ErrorAuthor = 'server' | 'browser'

/**
 * How bad it is (decision 0019 point 2): `error`, something failed (the default, and every group before levels); or
 * `warning`, something went wrong that the work around it survived (a courtesy message that could not go out). A
 * warning is listed and counted like an error, never fires the `new-error` alert and never makes a plugin unhealthy.
 */
export const ERROR_LEVELS = ['error', 'warning'] as const
export const ErrorLevel = z.enum(ERROR_LEVELS)
export type ErrorLevel = z.infer<typeof ErrorLevel>

/** One group of errors: the same error (by fingerprint), however often it happened. */
export interface ErrorGroup {
  id: string
  source: ErrorSource
  /** `error` or `warning` (decision 0019 point 2). */
  level: ErrorLevel
  /** The plugin whose code failed (a subscription, a job, a sandbox), when it was one. */
  plugin: string | null
  /** The job or task it came from (`retention.purge`). */
  scope: string | null
  /**
   * Who wrote the sample: `server`, SHADE's own code; `browser`, a site's visitors (`site`) or a plugin's admin part in
   * an editor's browser (decision 0019). A browser's name, message and stack are its text, or an attacker's: a
   * forwarder of `errors.error.reported` sends them on as such, and nothing quotes them in an alert or an email (0019).
   */
  reported: ErrorAuthor
  name: string
  /** The latest sample: its message and stack, scrubbed of addresses and query strings. */
  message: string
  stack: string | null
  requestId: string | null
  method: string | null
  /** The request's or the page's path, never its query string. */
  path: string | null
  /** SHADE's version when it last happened. */
  version: string
  /** The site build the latest sample came from, when the site's report named one (`SiteErrorInput.release`). */
  release: string | null
  count: number
  firstSeenAt: string
  lastSeenAt: string
  /** Set while the group is resolved; it opens again when the error happens again. */
  resolvedAt: string | null
  /** When a resolved group happened again. */
  reopenedAt: string | null
  /** How often it happened on each of the last 14 days, oldest first (today last). */
  daily: number[]
}

export const ErrorStatus = z.enum(['open', 'resolved', 'all'])
export type ErrorStatus = z.infer<typeof ErrorStatus>

export const ErrorListQuery = ListQuery.extend({
  status: ErrorStatus.default('open'),
  /** `api`, `hook`, `job`, `sandbox`, `site`, or a plugin's `plugin:<name>`. */
  source: z.string().regex(/^(api|hook|job|sandbox|site|plugin:[a-z][a-z0-9-]*)$/).optional(),
  /** Only errors or only warnings; both when left out. */
  level: ErrorLevel.optional()
})
export type ErrorListQuery = z.infer<typeof ErrorListQuery>

export const ResolveErrorInput = z.object({
  resolved: z.boolean(),
  /** The group's `lastSeenAt` as the admin saw it: a resolve leaves a group that happened again since then open. */
  seenAt: z.iso.datetime({ offset: true }).optional()
})
export type ResolveErrorInput = z.infer<typeof ResolveErrorInput>

/** A site build's release name: what `SiteErrorInput.release` takes. */
export const SITE_RELEASE = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,99}$/

/** What a site's browser reports (`POST /api/v1/user/errors`): small, and never a body, a cookie or an address. */
export const SiteErrorInput = z.object({
  name: z.string().trim().max(100).optional(),
  message: z.string().trim().min(1).max(1000),
  stack: z.string().max(8000).optional(),
  /** The page's path; its query string and hash are dropped. */
  path: z.string().trim().max(500).regex(/^\//, 'A path starts with /'),
  /**
   * The site build the page came from (`reportErrors({ release })`), so an error points at the deploy that caused it.
   * A release name as error servers take it: letters, digits and `._@+-`, no spaces or slashes.
   */
  release: z.string().trim().max(100).regex(SITE_RELEASE, 'A release is letters, digits and ._@+-').optional()
})
export type SiteErrorInput = z.infer<typeof SiteErrorInput>

/** The places of the admin a plugin's screen parts fill (decision 0009), each in an error boundary of its own. */
export const ADMIN_PART_KINDS = ['widget', 'panel', 'contact-panel', 'settings'] as const
export type AdminPartKind = (typeof ADMIN_PART_KINDS)[number]

/**
 * What the admin reports when a plugin's dashboard widget, entry panel or settings section fails in an editor's
 * browser (`POST /api/errors/plugin-parts`, decision 0019): which part of which plugin, the error, and the admin's
 * path. Small, and never the screen's data, a cookie or who was signed in.
 */
export const PluginPartErrorInput = z.object({
  plugin: z.string().max(100).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
  part: z.enum(ADMIN_PART_KINDS),
  id: z.string().max(60).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
  name: z.string().trim().max(100).optional(),
  message: z.string().trim().min(1).max(1000),
  stack: z.string().max(8000).optional(),
  /** The admin's path; its query string and hash are dropped. */
  path: z.string().trim().max(500).regex(/^\//, 'A path starts with /')
})
export type PluginPartErrorInput = z.infer<typeof PluginPartErrorInput>

/** The site error endpoint takes at most this many bytes. */
export const SITE_ERROR_BODY_LIMIT = 16 * 1024

/**
 * The security alert rules (decision 0019), each over what core records:
 * - `failed-sign-ins`: a burst of failed sign-ins;
 * - `rate-limited`: repeated rate-limit refusals (`protection.rate-limited`);
 * - `new-token`: a new API token;
 * - `plugins`: a plugin installed, or held by its limits;
 * - `admins`: a new admin, or a role change;
 * - `permission-refusals`: a surge of permission refusals by one account;
 * - `plugin-refusals`: a surge of permission refusals of one plugin acting as itself (decision 0008);
 * - `user-roles`: a user given a role whose members give roles themselves (audit meta `givesRoles`, decision 0011), by an
 *   admin or by another user;
 * - `new-error`: a new error group;
 * - `feature-health`: a core feature paused after repeated failures, or a required one that keeps failing (decision 0004 point 20
 *   point 6), raised by the features' health round on the worker;
 * - `plugin-health`: a plugin unhealthy for 10 minutes (decision 0010 point 23), raised by the plugins' health checks
 *   (`raiseAlert`), not by a rule of its own over the log;
 * - `backups`: no good backup in the last 26 hours (decision 0003 point 9.8), raised by the backups' check on the worker;
 * - `email-suppressed`: a team member's address, or one a form notifies, was blocked after a bounce or a complaint
 *   (decision 0010 point 29.3): the business stops getting its own mail;
 * - `limits`: one of the instance's usage limits reached 80% or 100% (decision 0002 point 17.7), once per limit and level a day;
 * - `outside-service`: SHADE has not called an outside service for 10 minutes in one stretch because it kept failing
 *   (its circuit breaker, decision 0019 point 13.11), named by the feature or plugin that calls it and its host, once per
 *   stretch.
 */
export const ALERT_RULES = ['failed-sign-ins', 'rate-limited', 'new-token', 'plugins', 'admins', 'user-roles', 'permission-refusals', 'plugin-refusals', 'new-error', 'plugin-health', 'feature-health', 'programs', 'backups', 'email-suppressed', 'limits', 'outside-service'] as const
export const AlertRule = z.enum(ALERT_RULES)
export type AlertRule = z.infer<typeof AlertRule>

export interface AlertRulesView {
  rules: { rule: AlertRule, on: boolean }[]
  /** Without email, alerts are only listed on the Errors screen. */
  emailConfigured: boolean
}

export const UpdateAlertRulesInput = z.object({
  rules: z.partialRecord(AlertRule, z.boolean())
})
export type UpdateAlertRulesInput = z.infer<typeof UpdateAlertRulesInput>

/** One alert: a rule that fired, with what it saw. At most one per rule per hour; repeats within it are counted. */
export interface SecurityAlert {
  id: string
  rule: AlertRule
  /** How many events it saw within its hour. */
  count: number
  /** What happened, as the audit log or the error log said it (in English), at most ten. */
  items: string[]
  firstAt: string
  lastAt: string
  /** When the admins were emailed; null when email is not set up or sending failed. */
  emailedAt: string | null
}

/**
 * Whether background work runs (decision 0002 point 3, decision 0019): the worker container role writes a heartbeat;
 * without one for two minutes, every admin screen says so. The details are for those who read the error log.
 */
export interface BackgroundWorkStatus {
  /** False when no worker heartbeat came in for two minutes (never on the `all` container role, which runs it itself). */
  running: boolean
  /** When the last heartbeat came in (ISO), and from which worker; for admins only, and only when one was ever seen. */
  lastSeenAt?: string
  worker?: string
}
