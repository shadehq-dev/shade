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
  const message = apiErrorOf(error)?.message
  return message ? serverMessage(message) : fallback ?? useNuxtApp().$i18n.t('common.errors.generic')
}

/**
 * A message from the API in the admin's language (known issue 3.3): the server writes them in English, and the fixed
 * ones have a Dutch translation in `i18n/labels/errors.nl.json`, plugins' in their own files (utils/plugin-texts.ts).
 * Others (with values filled in) stay as they are.
 */
export function serverMessage(message: string): string {
  const locale = useNuxtApp().$i18n.locale.value
  return (locale === 'nl' ? (DUTCH_MESSAGES as Record<string, string>)[message] : undefined) ?? pluginText('errors', locale, message) ?? message
}

/** VALIDATION issues as UForm errors (`form.setErrors(...)`), so they appear under the matching fields. */
export function apiFormErrors(error: unknown): { name: string, message: string }[] {
  return (apiErrorOf(error)?.issues ?? []).filter(issue => issue.path).map(issue => ({ name: issue.path, message: serverMessage(issue.message) }))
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
