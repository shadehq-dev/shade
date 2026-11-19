import type { ErrorCode, MessageParams, ValidationIssue } from './common.ts'
import type * as z from 'zod'

/**
 * A message by key (decision 0004 point 19): `{ key: 'media.errors.tooLarge', params: { file: 'photo.jpg', mb: 20 } }`. The key
 * is one of the admin's texts (a feature's `admin/locales`, a plugin's under its own name: `<plugin>.errors.…`), which the admin
 * shows in the editor's language with the values filled in; the English sentence beside it stays for the log and the
 * API's other clients.
 */
export interface MessageKey {
  key: string
  params?: MessageParams
}

/**
 * The only error type core services throw on purpose.
 * The API maps `code` to an HTTP status (see apps/api/src/http/errors.ts);
 * anything else that escapes a service is a bug and becomes a 500.
 */
export class ShadeError extends Error {
  override readonly name = 'ShadeError'
  /** The admin's translation key for the message, and its values (decision 0004 point 19); none for a sentence only. */
  readonly key: string | undefined
  readonly params: MessageParams | undefined
  readonly code: ErrorCode
  readonly issues: ValidationIssue[] | undefined

  constructor(code: ErrorCode, message: string, issues?: ValidationIssue[], keyed?: MessageKey) {
    super(message)
    this.code = code
    this.issues = issues
    this.key = keyed?.key
    this.params = keyed?.params
  }
}

/**
 * An error helper (decision 0004 point 19): by key, `notFound({ key, params }, 'English sentence')`; with nothing, `notFound()`,
 * its own sentence by its key in the shell's texts (`common.errors.*`). A sentence alone (`notFound` with a string) is
 * left for plugins' `errors.nl.json`; core's messages all have a key (`apps/admin/test/checks/messages.test.ts`).
 */
export interface ErrorHelper {
  (message?: string): ShadeError
  (keyed: MessageKey, message: string): ShadeError
}

const helper = (code: ErrorCode, fallback: string, fallbackKey: MessageKey): ErrorHelper =>
  ((first?: string | MessageKey, message?: string) => {
    if (typeof first === 'object') return new ShadeError(code, message ?? fallback, undefined, first)
    return first === undefined ? new ShadeError(code, fallback, undefined, fallbackKey) : new ShadeError(code, first)
  }) as ErrorHelper

export function isShadeError(error: unknown): error is ShadeError {
  return error instanceof ShadeError
}

export const notFound = helper('NOT_FOUND', 'Not found', { key: 'common.errors.notFound' })
export const forbidden = helper('FORBIDDEN', 'Forbidden', { key: 'common.errors.forbidden' })
export const unauthorized = helper('UNAUTHORIZED', 'Unauthorized', { key: 'common.errors.unauthorized' })
export const conflict = helper('CONFLICT', 'Conflict', { key: 'common.errors.conflict' })
/** RATE_LIMITED (429): too many requests from this caller; the API sets when to try again (`Retry-After`). */
export const rateLimited = helper('RATE_LIMITED', 'Too many requests. Try again later.', { key: 'common.errors.rateLimited' })
/**
 * UNAVAILABLE (503): too busy for this request just now, try again shortly. Unlike the other codes it is the server's
 * doing, not the caller's, so the API records it in the error log (decision 0019).
 */
export const serviceUnavailable = helper('UNAVAILABLE', 'Service unavailable', { key: 'common.errors.serviceUnavailable' })

/**
 * CONFLICT when what a save is based on changed since it was read (the concurrency pass, 13 November 2026). `base` is
 * the `updatedAt` the caller read (`BaseUpdatedAt`: null when nothing was stored then), `current` the row's, read under
 * the save's lock (null when there is none now). Left out (`undefined`), nothing is checked. Compared to the millisecond,
 * as JSON carries it. The admin says someone else changed it meanwhile and offers to reload.
 */
export function assertUnchangedSince(base: string | null | undefined, current: Date | null | undefined): void {
  if (base === undefined) return
  if ((base === null ? null : new Date(base).getTime()) === (current ? current.getTime() : null)) return
  throw changedMeanwhile()
}

/** The CONFLICT `assertUnchangedSince` throws, for a save that finds the change some other way (a first save made meanwhile). */
export const changedMeanwhile = (): ShadeError => conflict({ key: 'common.errors.changedMeanwhile' }, 'Someone else changed this meanwhile. Reload to see their changes.')

const REFUSED = Symbol('refused action')
const REFUSED_PLUGIN = Symbol('refused plugin')
const REFUSED_REASON = Symbol('refused reason')

/** Who was refused besides the action, and why: the plugin acting as itself, the reason `decide()` or a check gave. */
export interface RefusedBy {
  plugin?: string | undefined
  /** `switched-off`, `ceiling`, `not-granted`, `condition` (decision 0050 point 7), or a capability check's words. */
  reason?: string | undefined
}

/**
 * FORBIDDEN for an actor whose role lacks `action` (thrown by `assertCan`). It carries the action, so the API can
 * record permission refusals per actor (decision 0019 point 6), the plugin when a plugin acting as itself was refused,
 * so they are recorded per plugin (decision 0008), and the reason when known (decision 0050 point 7); other FORBIDDEN
 * errors carry none.
 */
export function permissionRefused(action: string, message: string, by: RefusedBy = {}): ShadeError {
  return Object.assign(new ShadeError('FORBIDDEN', message), {
    [REFUSED]: action,
    ...(by.plugin ? { [REFUSED_PLUGIN]: by.plugin } : {}),
    ...(by.reason ? { [REFUSED_REASON]: by.reason } : {})
  })
}

/** The action a permission refusal (`permissionRefused`) refused, or null for any other error. */
export function refusedAction(error: unknown): string | null {
  return isShadeError(error) ? (error as ShadeError & { [REFUSED]?: string })[REFUSED] ?? null : null
}

/** The plugin acting as itself that a permission refusal refused, or null (an account, or any other error). */
export function refusedPlugin(error: unknown): string | null {
  return isShadeError(error) ? (error as ShadeError & { [REFUSED_PLUGIN]?: string })[REFUSED_PLUGIN] ?? null : null
}

/** Why a permission refusal (`permissionRefused`) refused, when it said, or null. */
export function refusedReason(error: unknown): string | null {
  return isShadeError(error) ? (error as ShadeError & { [REFUSED_REASON]?: string })[REFUSED_REASON] ?? null : null
}
/** The key of the sentence a VALIDATION error says when it has no other: "Invalid input". */
export const INVALID_INPUT: MessageKey = { key: 'common.errors.invalidInput' }

/**
 * VALIDATION by key, `validation({ key, params }, sentence, issues?)` (decision 0004 point 19), or with nothing but its issues,
 * `validation(undefined, issues)`: "Invalid input" by its key. A sentence alone is left for plugins (see ErrorHelper).
 */
export function validation(message?: string, issues?: ValidationIssue[]): ShadeError
export function validation(keyed: MessageKey, message: string, issues?: ValidationIssue[]): ShadeError
export function validation(first?: string | MessageKey, second?: string | ValidationIssue[], third?: ValidationIssue[]): ShadeError {
  if (typeof first === 'object') return new ShadeError('VALIDATION', typeof second === 'string' ? second : 'Invalid input', third, first)
  const issues = Array.isArray(second) ? second : undefined
  return first === undefined ? new ShadeError('VALIDATION', 'Invalid input', issues, INVALID_INPUT) : new ShadeError('VALIDATION', first, issues)
}

/**
 * Converts a ZodError into a VALIDATION ShadeError with flattened `path`/`message` issues: "Invalid input" by its key,
 * or `message` by `keyed`. A refinement's issue says its message by key when it gives one (decision 0004 point 19):
 * `.refine(check, { message: 'Ends before it starts', params: { key: 'timeRules.errors.endsBeforeStart' } })`, and
 * `ctx.addIssue({ code: 'custom', message, params: { key } })` the same. Zod's own checks (`.regex`, `z.url`,
 * `z.literal`) keep no params: write one as a refinement to give it a key.
 */
export function fromZodError(error: z.ZodError, message?: string, keyed?: MessageKey): ShadeError {
  const issues: ValidationIssue[] = error.issues.map((issue) => {
    const params = issue.code === 'custom' ? issue.params as { key?: unknown, params?: unknown } | undefined : undefined
    return {
      path: issue.path.map(String).join('.'),
      message: issue.message,
      ...(typeof params?.key === 'string' ? { key: params.key, ...(params.params ? { params: params.params as ValidationIssue['params'] } : {}) } : {})
    }
  })
  if (message === undefined) return validation(INVALID_INPUT, 'Invalid input', issues)
  return keyed ? validation(keyed, message, issues) : validation(message, issues)
}

/**
 * Parses untrusted input with `schema`. Returns the parsed output (defaults applied)
 * or throws a VALIDATION ShadeError. Use at the top of every service and route.
 */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input)
  if (!result.success) throw fromZodError(result.error)
  return result.data
}
