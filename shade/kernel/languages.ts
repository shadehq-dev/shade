/*
 * Languages for what visitors read (decision 0008 point 7, batch ES2): which of the languages there are texts in fits
 * the one asked for, and dates written in it. Browser-safe: no Node, no database.
 */

/**
 * A language tag's primary code in lower case (`en-GB` → `en`, `nl_BE` → `nl`), or `''` when it isn't one. Takes the
 * first of an `Accept-Language` header (`de-DE,de;q=0.9` → `de`).
 */
export function primaryLanguage(tag: string | null | undefined): string {
  const code = (tag ?? '').trim().split(/[-_;,]/)[0]!.toLowerCase()
  return /^[a-z]{2,3}$/.test(code) ? code : ''
}

/**
 * A language as `Intl` formats dates, numbers and money in it: the tag itself, but a bare `en` as European English
 * (`en-GB`: day before month, `€ 5.00`), and a tag `Intl` does not know as `en-GB` too.
 */
export function formattingLocale(language: string): string {
  const tag = language.trim().replace(/_/g, '-')
  if (!tag || tag.toLowerCase() === 'en') return 'en-GB'
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([tag]).length ? tag : 'en-GB'
  } catch {
    return 'en-GB'
  }
}

/** The tags of an `Accept-Language` header, best first (`de-DE,de;q=0.9,en;q=0.8` → `de-DE`, `de`, `en`); `*` and `q=0` left out. */
function acceptedTags(header: string): string[] {
  return header.split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';')
      const q = params.map(param => /^\s*q\s*=\s*([\d.]+)\s*$/i.exec(param)?.[1]).find(Boolean)
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q), index }
    })
    .filter(({ tag, q }) => tag && tag !== '*' && q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map(({ tag }) => tag)
}

/**
 * The one of `available` that fits `tag` (a language tag or an `Accept-Language` header): the same tag in any case,
 * else one with its primary code (`nl-BE` → `nl`, `nl` → `nl-BE`); for a header, its tags best first. Undefined when
 * none fits.
 */
export function fittingLanguage(tag: string | null | undefined, available: readonly string[]): string | undefined {
  const lower = available.map(language => language.toLowerCase())
  for (const wanted of tag ? acceptedTags(tag) : []) {
    const exact = lower.indexOf(wanted.toLowerCase().replace(/_/g, '-'))
    if (exact >= 0) return available[exact]!
    const primary = primaryLanguage(wanted)
    const same = primary ? available.find(language => primaryLanguage(language) === primary) : undefined
    if (same) return same
  }
  return undefined
}

/**
 * Which of `available` (the languages there are texts in, such as a plugin's locale files or a site's languages) to
 * use for `wanted`: a page's language (`nl-BE`), an `Accept-Language` header, or a list of either, best first; each
 * as `fittingLanguage` matches it. When none fits, `fallback` when it fits, else `en` when available, else the first
 * available. Throws without any available.
 */
export function pickLanguage(wanted: string | readonly (string | null | undefined)[] | null | undefined, available: readonly string[], fallback?: string): string {
  if (!available.length) throw new Error('pickLanguage: no languages to pick from')
  for (const tag of typeof wanted === 'string' ? [wanted] : wanted ?? []) {
    const found = fittingLanguage(tag, available)
    if (found) return found
  }
  return fittingLanguage(fallback, available) ?? fittingLanguage('en', available) ?? available[0]!
}

export interface DateRangeOptions {
  /** The IANA time zone to write it in (the site's, decision 0017 point 5). */
  timeZone: string
  /** With the times of day (the default), or the dates only. */
  time?: boolean
}

/**
 * A time from `start` to `end` in a language, in `timeZone`: within one day the date once with both times
 * (`maandag 19 oktober 2026, 09:00–10:00`, `Monday, 19 October 2026, 09:00–10:00`), across days both ends
 * (`19–21 October 2026` without times). 24-hour clock; a bare `en` is written the European way.
 */
export function formatDateRange(start: Date | string, end: Date | string, language: string, options: DateRangeOptions): string {
  const from = new Date(start)
  const to = new Date(end)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Error('formatDateRange: not a date')
  const locale = formattingLocale(language)
  const { timeZone, time = true } = options
  const date: Intl.DateTimeFormatOptions = { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
  const day = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
  if (!time) return new Intl.DateTimeFormat(locale, { timeZone, day: 'numeric', month: 'long', year: 'numeric' }).formatRange(from, to)
  if (day(from) === day(to)) {
    const clock = new Intl.DateTimeFormat(locale, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    return `${new Intl.DateTimeFormat(locale, date).format(from)}, ${clock.format(from)}–${clock.format(to)}`
  }
  return new Intl.DateTimeFormat(locale, { ...date, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatRange(from, to)
}
