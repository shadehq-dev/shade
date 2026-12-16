import * as z from 'zod'
import { ListQuery } from '../../../../kernel/common.ts'

/*
 * The error log and security alerts (decision 0018): browser-safe types and input schemas, for the API, the admin's
 * Errors screen and the site's error reports.
 */

/**
 * Where an error happened: the API (a 500, an unhandled rejection), a module's hook, a background job, a module that
 * could not load (`package:<name>`), an untrusted module's sandbox, or a site's browser.
 */
export type ErrorSource = 'api' | 'hook' | 'job' | 'sandbox' | 'site' | `package:${string}`

/** Who wrote an error's sample: SHADE's own code, or a browser (decision 0018). */
export type ErrorAuthor = 'server' | 'browser'

/**
 * How bad it is (decision 0018 point 2): `error`, something failed (the default, and every group before levels); or
 * `warning`, something went wrong that the work around it survived (a courtesy message that could not go out). A
 * warning is listed and counted like an error, never fires the `new-error` alert and never makes a module unhealthy.
 */
export const ERROR_LEVELS = ['error', 'warning'] as const
export const ErrorLevel = z.enum(ERROR_LEVELS)
export type ErrorLevel = z.infer<typeof ErrorLevel>

/** One group of errors: the same error (by fingerprint), however often it happened. */
export interface ErrorGroup {
  id: string
  source: ErrorSource
  /** `error` or `warning` (decision 0018 point 2). */
  level: ErrorLevel
  /** The module whose code failed (a subscription, a job, a sandbox), when it was one. */
  plugin: string | null
  /** The job or task it came from (`retention.purge`). */
  scope: string | null
  /**
   * Who wrote the sample: `server`, SHADE's own code; `browser`, a site's visitors (`site`) or a module's admin part in
   * an editor's browser (decision 0018). A browser's name, message and stack are its text, or an attacker's: a
   * forwarder of `errors.error.reported` sends them on as such, and nothing quotes them in an alert or an email (0018).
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
  /** `api`, `hook`, `job`, `sandbox`, `site`, or a module's `package:<name>`. */
  source: z.string().regex(/^(api|hook|job|sandbox|site|package:[a-z][a-z0-9-]*)$/).optional(),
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

/** What a site's browser reports (`POST /api/v1/account/errors`): small, and never a body, a cookie or an address. */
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

/** The places of the admin a module's screen parts fill (decision 0012), each in an error boundary of its own. */
export const ADMIN_PART_KINDS = ['widget', 'panel', 'contact-panel', 'organisation-panel', 'settings', 'entry-action', 'entry-chip'] as const
export type AdminPartKind = (typeof ADMIN_PART_KINDS)[number]

/**
 * What the admin reports when a module's dashboard widget, entry panel or settings section fails in an editor's
 * browser (`POST /api/errors/module-parts`, decision 0018): which part of which module, the error, and the admin's
 * path. Small, and never the screen's data, a cookie or who was signed in.
 */
export const ModulePartErrorInput = z.object({
  plugin: z.string().max(100).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
  part: z.enum(ADMIN_PART_KINDS),
  id: z.string().max(60).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
  name: z.string().trim().max(100).optional(),
  message: z.string().trim().min(1).max(1000),
  stack: z.string().max(8000).optional(),
  /** The admin's path; its query string and hash are dropped. */
  path: z.string().trim().max(500).regex(/^\//, 'A path starts with /')
})
export type ModulePartErrorInput = z.infer<typeof ModulePartErrorInput>

/** The site error endpoint takes at most this many bytes. */
export const SITE_ERROR_BODY_LIMIT = 16 * 1024

/**
 * A security alert rule's text (its title, its help) in each admin language. The rules are registered by the parts
 * whose records they read (`registerAlertRule`, errors/server/alerts.ts, plan F2c), each with its texts: there is no
 * central list.
 */
export interface AlertRuleText {
  en: string
  nl: string
}

export interface AlertRulesView {
  rules: { rule: string, on: boolean, title: AlertRuleText, help: AlertRuleText }[]
  /** Without email, alerts are only listed on the Errors screen. */
  emailConfigured: boolean
}

export const UpdateAlertRulesInput = z.object({
  rules: z.record(z.string().max(64), z.boolean())
})
export type UpdateAlertRulesInput = z.infer<typeof UpdateAlertRulesInput>

/** One alert: a rule that fired, with what it saw. At most one per rule per hour; repeats within it are counted. */
export interface SecurityAlert {
  id: string
  rule: string
  /** The rule's title; its name for a rule no part registers any more. */
  title: AlertRuleText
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
 * Whether background work runs (decision 0004 point 3, decision 0018): the worker container role writes a heartbeat;
 * without one for two minutes, every admin screen says so. The details are for those who read the error log.
 */
export interface BackgroundWorkStatus {
  /** False when no worker heartbeat came in for two minutes (never on the `all` container role, which runs it itself). */
  running: boolean
  /** When the last heartbeat came in (ISO), and from which worker; for admins only, and only when one was ever seen. */
  lastSeenAt?: string
  worker?: string
}
