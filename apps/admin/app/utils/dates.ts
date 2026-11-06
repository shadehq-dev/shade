/**
 * A date, or a date and time, in the admin's language ("17 okt 2026, 14:05"; frontend plan step 8). Lists and
 * details use it instead of `toLocaleString()`, which follows the browser's language rather than the admin's.
 */
export function formatDate(value: string | Date, kind: 'date' | 'dateTime' = 'dateTime'): string {
  const { locale } = useNuxtApp().$i18n
  return new Date(value).toLocaleString(locale.value, kind === 'date' ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' })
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
