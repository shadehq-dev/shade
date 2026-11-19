import type { CurrentTeamMember } from '@shadestack/core/schema'

/*
 * Every date the admin shows (UI review 5c): in the admin's language, never the browser's, and in the site's time zone
 * (Settings), never the browser's. Lists show how long ago ("3 hours ago", `<RelativeTime>`, the exact moment on
 * hover); details show the exact moment (`formatDate`). A calendar date without a time (a date field's value) is a
 * day, not a moment: `formatDay` shows it as it is, in no time zone.
 */

type DateKind = 'date' | 'dateTime'

/**
 * The conventions dates are written in per admin language: English ones the European way ("11 Nov 2026, 00:30",
 * day first, 24-hour clock), as SHADE's market is (decision 0018), not the American default of `en`.
 */
const dateLocale = (locale: string) => (locale === 'en' ? 'en-GB' : locale)

/** The exact moment in `locale` and `timeZone` ("17 okt 2026, 14:05"); the pure part of `formatDate`, for tests. */
export function formatMoment(value: string | Date, locale: string, timeZone: string | undefined, kind: DateKind = 'dateTime'): string {
  const style: Intl.DateTimeFormatOptions = kind === 'date' ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' }
  return new Date(value).toLocaleString(dateLocale(locale), { ...style, timeZone })
}

/** A calendar date (`2026-11-10`) in `locale` ("10 nov 2026"): the same day everywhere, whatever the time zone. */
export function formatCalendarDay(day: string, locale: string): string {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString(dateLocale(locale), { dateStyle: 'medium', timeZone: 'UTC' })
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60]
]

/** How long ago (or how soon) `value` is, from `now`, in `locale`; null under a minute. The pure part of `timeAgo`. */
export function relativeTo(value: string | Date, now: number, locale: string): string | null {
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const seconds = (new Date(value).getTime() - now) / 1000
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit)
  }
  return null
}

/** The site's time zone, which `/api/auth/me` sends with the signed-in team member; the browser's until then. */
function siteTimeZone(): string | undefined {
  return useState<CurrentTeamMember | null | undefined>('session:teamMember').value?.siteTimeZone
}

/** A date, or a date and time, in the admin's language and the site's time zone ("17 okt 2026, 14:05"). */
export function formatDate(value: string | Date, kind: DateKind = 'dateTime'): string {
  return formatMoment(value, useNuxtApp().$i18n.locale.value, siteTimeZone(), kind)
}

/** A calendar date without a time (a date field's value) in the admin's language. */
export function formatDay(day: string): string {
  return formatCalendarDay(day, useNuxtApp().$i18n.locale.value)
}

/** "3 hours ago", "yesterday", "just now", in the admin's language. In a list, `<RelativeTime>` adds the exact moment. */
export function timeAgo(iso: string): string {
  const { locale, t } = useNuxtApp().$i18n
  return relativeTo(iso, Date.now(), locale.value) ?? t('common.time.justNow')
}
