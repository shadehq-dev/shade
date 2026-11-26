/*
 * Taking personal and secret text out of what leaves a running instance (decision 0018 point 2; decision 0018 point 11.6): the
 * error log's sample, and every line the logger writes. Pure: no database.
 *
 * - `scrub` takes out what may be personal or secret: email addresses, IP addresses, query strings, credentials in URLs,
 *   API tokens, bearer and basic credentials, payment providers' keys.
 * - `scrub(text, max, { strict: true })` also hides what identifies a person or a customer without being a secret: IBANs,
 *   UUIDs and long numbers (phone numbers, citizen and customer numbers, invoice series), keeping dates, times and Unix
 *   timestamps readable. For text that leaves the instance to a party the admin does not run (error forwarding).
 */

// Email addresses in any script (`jörg@müller.de`, an IDN in Unicode or as `xn--`): letters, combining marks and digits
// of every language (the `u` flag), where `\w` would stop at the first letter beyond ASCII and print the rest.
const EMAIL = /[\p{L}\p{M}\p{N}_.%+-]+@[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+/gu
const IPV4 = /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g
// IPv6 addresses: full (at least three colons), compressed with groups on both sides of `::`, the loopback, and
// IPv4 addresses written as IPv6.
const IPV6 = /::ffff:(?:\d{1,3}\.){3}\d{1,3}|\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4}\b|::1\b/gi
// A query string: from `?` to the next space, quote, bracket, hash or colon (so a stack frame keeps its line).
const QUERY = /\?[^\s#'"()<>:]*/g
// A user name and password in a URL (`https://user:secret@host`). Taken out before the email rule, which would keep
// the scheme and the password.
const USERINFO = /\b([a-z][\w+.-]*:\/\/)[^\s/?#@]+@/gi
// SHADE's API tokens (`shd_…`) and bearer values.
const TOKEN = /\bshd_[\w-]+|\b(Bearer)\s+[\w.~+/-]+=*/gi
// HTTP basic credentials: base64 with a digit, `+`, `/`, `=` or a capital after a small letter (so that `Basic
// configuration` stays).
const BASIC = /\b([Bb]asic)\s+(?=[A-Za-z0-9+/]*(?:[0-9+/]|[a-z][A-Z]|=))[A-Za-z0-9+/]{4,}={0,2}/g
// Payment providers' keys: Mollie's `live_…` and `test_…`, Stripe's `sk_live_…`, `pk_test_…` and `rk_live_…`.
const PROVIDER_KEY = /\b(?:[spr]k_)?(?:live|test)_[A-Za-z0-9]{16,}\b/g

// The strict level (`scrub`'s `strict`): IBANs, UUIDs and long numbers, with dates and timestamps kept.
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g
/**
 * Six digits or more, optionally split by single spaces, dots or dashes, with an optional `+`: phone numbers, BSNs,
 * customer numbers, invoice series. Each step takes exactly one digit, so a long run of digits is read once.
 */
const LONG_NUMBER = /\+?\d(?:[ .-]?\d){5,}/g

/*
 * What stays readable, so a developer still knows when something happened (plan ER3b): dates and times as ISO 8601
 * writes them (`2026-11-17`, `2026-11-17T10:15:00.250+01:00`, `20261117`) with a year from 1970 to 2099 and a real
 * month and day, and Unix timestamps in seconds (10 digits) or milliseconds (13) from 2001 to 2100 that start with 1.
 * Each stands on its own: not joined to other digits by a space, dot or dash (an ISO date by a dot or dash), and not
 * after a `+` (a phone number's).
 * Bounded and without nested repeats, so none can backtrack far.
 */
const ALONE_BEFORE = String.raw`(?<![\d+])(?<!\d[ .-])`
const ALONE_AFTER = String.raw`(?!\d)(?![ .-]\d)`
// An ISO date's dashes set it apart from a number before it with a space, so only a dot or a dash joins it to one.
const ISO_DATE = new RegExp(String.raw`(?<![\d+])(?<!\d[.-])(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d{1,9})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?(?![\d:])(?![-.]\d)`, 'g')
const COMPACT_DATE = new RegExp(String.raw`${ALONE_BEFORE}(\d{4})(\d{2})(\d{2})${ALONE_AFTER}`, 'g')
const EPOCH = new RegExp(String.raw`${ALONE_BEFORE}1\d{9}(?:\d{3})?${ALONE_AFTER}`, 'g')
/** Unix seconds from 2001-01-01 up to 2100-01-01. */
const EPOCH_FROM = 978_307_200
const EPOCH_UNTIL = 4_102_444_800

/** Whether year, month and day (and a time, if there is one) make a real date from 1970 to 2099. */
function realDate(year: string, month: string, day: string, hour?: string, minute?: string, second?: string): boolean {
  const [y, m, d] = [Number(year), Number(month), Number(day)]
  if (y < 1970 || y > 2099 || m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return false
  return hour === undefined || (Number(hour) < 24 && Number(minute) < 60 && (second === undefined || Number(second) < 61))
}

/** Whether 10 digits are Unix seconds, or 13 milliseconds, from 2001 to 2100. */
function realEpoch(digits: string): boolean {
  const seconds = Number(digits.length === 13 ? digits.slice(0, 10) : digits)
  return seconds >= EPOCH_FROM && seconds < EPOCH_UNTIL
}

/**
 * Long numbers hidden as `[number:<digits>]` (how many digits it had, so a BSN shows apart from a long id), with dates,
 * times and Unix timestamps kept. They are set aside first, behind markers no pattern reads as a digit, so a number
 * beside them can't swallow them, and put back after.
 */
function hideNumbers(text: string): string {
  const kept: string[] = []
  const keep = (match: string) => `${kept.push(match) - 1}`.replace(/\d/g, digit => String.fromCharCode(0xe010 + Number(digit)))
  const aside = text
    .replace(ISO_DATE, (match, y: string, m: string, d: string, hh?: string, mm?: string, ss?: string) => (realDate(y, m, d, hh, mm, ss) ? keep(match) : match))
    .replace(COMPACT_DATE, (match, y: string, m: string, d: string) => (realDate(y, m, d) ? keep(match) : match))
    .replace(EPOCH, match => (realEpoch(match) ? keep(match) : match))
  const hidden = aside.replace(LONG_NUMBER, match => `[number:${match.replace(/\D/g, '').length}]`)
  return hidden.replace(/([-]+)/g, (_marker, index: string) => kept[Number([...index].map(char => char.charCodeAt(0) - 0xe010).join(''))]!)
}

/** IBANs, UUIDs and long numbers hidden (the strict level). */
function hideIdentifiers(text: string): string {
  return hideNumbers(text.replace(UUID, '[id]').replace(IBAN, '[iban]'))
}

/**
 * `text` without email addresses, IP addresses, query strings, credentials in URLs, tokens and keys, cut to `max`
 * characters. With `strict`, also without IBANs (`[iban]`), UUIDs (`[id]`) and long numbers (`[number:<digits>]`).
 */
export function scrub(text: string, max: number, options: { strict?: boolean } = {}): string {
  const withoutUrls = text.replace(QUERY, '').replace(USERINFO, '$1[credentials]@')
  // The email rule is quadratic on a long run of address characters, so it only runs when there is an `@` to find.
  const scrubbed = (withoutUrls.includes('@') ? withoutUrls.replace(EMAIL, '[email]') : withoutUrls)
    .replace(BASIC, '$1 [token]')
    .replace(PROVIDER_KEY, '[token]')
    .replace(TOKEN, (_match, bearer?: string) => (bearer ? `${bearer} [token]` : '[token]'))
    .replace(IPV6, '[ip]')
    .replace(IPV4, '[ip]')
  return (options.strict ? hideIdentifiers(scrubbed) : scrubbed).slice(0, max)
}

/** Field names that are never printed, whatever they hold (decision 0018 point 11.6). */
const PRIVATE_KEY = /pass(word|wd)?|secret|token|cookie|authoriz|credential|api[-_]?key|bearer|session|^body$|headers?$|e-?mail|address$|^query|^(user|account|actor|member)(id|name)?$|phone|^name$/i

/** `ip`, `ip_address`, `clientIp`, `remote-ip`, `clientIP`: case matters here, so `tip` and `zipCode` are not caught. */
const IP_KEY = /(^|[-_.])ip([-_.A-Z]|$)|[a-z](Ip|IP)([A-Z]|$)/

/** Whether a field or attribute named `key` is never written, whatever it holds (decision 0018 point 11.6). */
export const isPrivateField = (key: string): boolean => PRIVATE_KEY.test(key) || IP_KEY.test(key)
