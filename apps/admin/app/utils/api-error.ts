import DUTCH_MESSAGES from '../../i18n/labels/errors.nl.json'
import type { ApiErrorBody } from '@shadestack/core/schema'

type ApiError = ApiErrorBody['error']

/** The `{ error }` body of a failed `$fetch` / `useFetch` call, when the API sent one. */
export function apiErrorOf(error: unknown): ApiError | undefined {
  const data = (error as { data?: unknown } | null)?.data as Partial<ApiErrorBody> | undefined
  return data?.error && typeof data.error.message === 'string' ? data.error : undefined
}

/** A message to show the user: the API's message, else `fallback` (default: the generic "something went wrong"). */
export function apiErrorMessage(error: unknown, fallback?: string): string {
  const body = apiErrorOf(error)
  return body?.message ? keyedServerMessage(body.message, body) : fallback ?? useNuxtApp().$i18n.t('common.errors.generic')
}

/**
 * Messages with a value filled in that the admin still shows in its own language: the English sentence's pattern, and
 * the shell's key that says it, given the pattern's groups as `target`. A build hook that answered with a redirect
 * (`buildHookRedirectMessage`, core's frontends and the website plugin alike) says where it points, scheme and host; so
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
 * A message from the API in the admin's language (known issue 3.3, decision 0029). One with a key (`keyed`) is said by
 * that admin text with its values filled in, when the admin has it. Otherwise by its English sentence: the fixed ones
 * have a Dutch translation in `i18n/labels/errors.nl.json`, plugins' in their own files (utils/plugin-texts.ts); the
 * stored outcomes with a value filled in (a build hook's or a webhook's redirect) have a pattern (`MESSAGE_PATTERNS`).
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
  return (locale.value === 'nl' ? (DUTCH_MESSAGES as Record<string, string>)[message] : undefined) ?? pluginText('errors', locale.value, message) ?? message
}

/** VALIDATION issues as UForm errors (`form.setErrors(...)`), so they appear under the matching fields. */
export function apiFormErrors(error: unknown): { name: string, message: string }[] {
  return (apiErrorOf(error)?.issues ?? []).filter(issue => issue.path).map(issue => ({ name: issue.path, message: keyedServerMessage(issue.message, issue) }))
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60]
]

/** "3 hours ago", "yesterday", "just now" — in the admin language. */
export function timeAgo(iso: string): string {
  const { locale, t } = useNuxtApp().$i18n
  const relative = new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' })
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit)
  }
  return t('common.time.justNow')
}
