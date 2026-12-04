import type { ApiErrorBody } from '@shadestack/core/schema'

type ApiError = ApiErrorBody['error']

/** The `{ error }` body of a failed `$fetch` / `useFetch` call, when the API sent one. */
export function apiErrorOf(error: unknown): ApiError | undefined {
  const data = (error as { data?: unknown } | null)?.data as Partial<ApiErrorBody> | undefined
  return data?.error && typeof data.error.message === 'string' ? data.error : undefined
}

/**
 * A save refused because someone else changed what it was based on since it was loaded (`assertUnchangedSince` on the
 * server): the screen shows `ChangedMeanwhileAlert` and offers to reload.
 */
export function isChangedMeanwhile(error: unknown): boolean {
  const body = apiErrorOf(error)
  return body?.code === 'CONFLICT' && body.key === 'common.errors.changedMeanwhile'
}

/**
 * Whether a failed call died because the server went away, not because it refused: no answer at all (the connection
 * broke), a 502, 503 or 504 from the proxy (no API body), or SHADE's own 503 while it starts. An answer with an API
 * message (a module's 502 or 504, maintenance, a busy server) is the API's own and is shown as it is.
 */
export function isServerGone(error: unknown): boolean {
  const { status, statusCode, response } = (error ?? {}) as { status?: number, statusCode?: number, response?: unknown }
  const code = status ?? statusCode
  if (code === undefined && !response) return true
  if (code !== 502 && code !== 503 && code !== 504) return false
  // SHADE answers 502 and 504 itself (a module that did not answer) and 503 in maintenance, with a message of its own;
  // only its starting 503 means the server is on its way back.
  const body = apiErrorOf(error)
  return !body || body.key === 'api.errors.starting'
}

/** A message to show the team member: the API's message, else `fallback` (default: the generic "something went wrong"). */
export function apiErrorMessage(error: unknown, fallback?: string): string {
  const body = apiErrorOf(error)
  // A bare "Invalid input" with its reasons beside it says the reasons instead.
  if (body?.key === 'common.errors.invalidInput' && body.issues?.length) return unshownIssueReasons(error, null).join('; ')
  return body?.message ? keyedServerMessage(body.message, body) : fallback ?? useNuxtApp().$i18n.t('common.errors.generic')
}

/**
 * Messages with a value filled in that the admin still shows in its own language: the English sentence's pattern, and
 * the shell's key that says it, given the pattern's groups as `target`. A build hook that answered with a redirect
 * (`buildHookRedirectMessage`, core's frontends and the website module alike) says where it points, scheme and host; so
 * does a webhook address's delivery (`webhookRedirectMessage`).
 */
const MESSAGE_PATTERNS: { pattern: RegExp, key: (target: string | undefined) => string }[] = [{
  pattern: /^The build hook answered with a redirect(?: to (\S+))?\. Update the build hook address to the new one\.$/,
  key: target => (target ? 'common.errors.buildHookRedirect' : 'common.errors.buildHookRedirectNowhere')
}, {
  pattern: /^The webhook answered with a redirect(?: to (\S+))?\. Update the webhook address to the new one\.$/,
  key: target => (target ? 'common.errors.webhookRedirect' : 'common.errors.webhookRedirectNowhere')
}]

/**
 * A message from the API in the admin's language (known issue 3.3, decision 0003 point 19). One with a key (`keyed`) is said by
 * that admin text with its values filled in, when the admin has it: every message of core has one. Otherwise by its
 * English sentence: a module's fixed ones have a Dutch translation in its own `errors.nl.json` (utils/module-texts.ts);
 * the stored outcomes with a value filled in (a build hook's or a webhook's redirect) have a pattern
 * (`MESSAGE_PATTERNS`).
 */
export function keyedServerMessage(message: string, keyed: { key?: string, params?: Record<string, string | number> }): string {
  const { t, te } = useNuxtApp().$i18n
  return keyed.key && te(keyed.key) ? t(keyed.key, keyed.params ?? {}) : serverMessage(message)
}

/** A message from the API by its English sentence alone (see `keyedServerMessage`): one argument, so `.map` takes it. */
export function serverMessage(message: string): string {
  const { locale, t } = useNuxtApp().$i18n
  for (const { pattern, key } of MESSAGE_PATTERNS) {
    const match = pattern.exec(message)
    if (match) return t(key(match[1]), { target: match[1] ?? '' })
  }
  return moduleText('errors', locale.value, message) ?? message
}

/**
 * Zod's own English reasons (checks that carry no key, such as `z.email()`), said in the admin's language with what
 * they want: "Enter a valid email address" and the like. Anything else keeps the sentence the API gave.
 */
const ZOD_REASONS: { pattern: RegExp, key: (match: RegExpExecArray) => { key: string, params?: Record<string, string> } }[] = [
  { pattern: /^Invalid email address$/, key: () => ({ key: 'common.validation.email' }) },
  { pattern: /^Invalid URL$/, key: () => ({ key: 'common.validation.url' }) },
  { pattern: /^Too small: expected string to have >=1 characters?$/, key: () => ({ key: 'common.validation.required' }) },
  { pattern: /^Too small: expected string to have >=(\d+) characters?$/, key: m => ({ key: 'common.validation.tooShort', params: { count: m[1]! } }) },
  { pattern: /^Too big: expected string to have <=(\d+) characters?$/, key: m => ({ key: 'common.validation.tooLong', params: { count: m[1]! } }) },
  { pattern: /^Too small: expected number to be >=(\d+)$/, key: m => ({ key: 'common.validation.tooLow', params: { count: m[1]! } }) },
  { pattern: /^Too big: expected number to be <=(\d+)$/, key: m => ({ key: 'common.validation.tooHigh', params: { count: m[1]! } }) },
  { pattern: /^Invalid input: expected \w+, received (undefined|null)$/, key: () => ({ key: 'common.validation.required' }) }
]

/** The reason one VALIDATION issue gives, readable: its own key, a known reason of Zod's, else its sentence. */
export function issueReason(issue: { message: string, key?: string, params?: Record<string, string | number> }): string {
  const { t } = useNuxtApp().$i18n
  if (!issue.key) {
    for (const { pattern, key } of ZOD_REASONS) {
      const match = pattern.exec(issue.message)
      if (match) {
        const { key: name, params } = key(match)
        return t(name, params ?? {})
      }
    }
  }
  return keyedServerMessage(issue.message, issue)
}

/**
 * After `form.setErrors(apiFormErrors(error))`: the reasons of the issues that no field shows (no path, or a field that
 * is not on the form), each under its label when it has one, for the summary. `form.getErrors()` holds only what a field took.
 */
export function unshownIssueReasons(error: unknown, form: { getErrors?: () => { name?: string }[] } | null | undefined, labels: Record<string, string> = {}): string[] {
  const shown = new Set(form?.getErrors?.().map(shownError => shownError.name))
  return (apiErrorOf(error)?.issues ?? [])
    .filter(issue => !shown.has(issue.path))
    .map(issue => (labels[issue.path] ? `${labels[issue.path]}: ` : '') + issueReason(issue))
}

/** VALIDATION issues as UForm errors (`form.setErrors(...)`), so they appear under the matching fields. */
export function apiFormErrors(error: unknown): { name: string, message: string }[] {
  return (apiErrorOf(error)?.issues ?? []).filter(issue => issue.path).map(issue => ({ name: issue.path, message: issueReason(issue) }))
}
