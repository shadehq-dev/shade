/**
 * A date, or a date and time, in the admin's language ("17 okt 2026, 14:05"; frontend plan step 8). Lists and
 * details use it instead of `toLocaleString()`, which follows the browser's language rather than the admin's.
 */
export function formatDate(value: string | Date, kind: 'date' | 'dateTime' = 'dateTime'): string {
  const { locale } = useNuxtApp().$i18n
  return new Date(value).toLocaleString(locale.value, kind === 'date' ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' })
}
