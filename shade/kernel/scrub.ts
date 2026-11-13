/*
 * Taking personal and secret text out of what leaves a running instance (decision 0019 point 2; decision 0019 point 11.6): the
 * error log's sample, and every line the logger writes. Pure: no database.
 *
 * - `scrub` takes out what may be personal or secret: email addresses, IP addresses, query strings, credentials in URLs,
 *   API tokens, bearer and basic credentials, payment providers' keys.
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

/**
 * `text` without email addresses, IP addresses, query strings, credentials in URLs, tokens and keys, cut to `max`
 * characters.
 */
export function scrub(text: string, max: number): string {
  return text
    .replace(QUERY, '')
    .replace(USERINFO, '$1[credentials]@')
    .replace(EMAIL, '[email]')
    .replace(BASIC, '$1 [token]')
    .replace(PROVIDER_KEY, '[token]')
    .replace(TOKEN, (_match, bearer?: string) => (bearer ? `${bearer} [token]` : '[token]'))
    .replace(IPV6, '[ip]')
    .replace(IPV4, '[ip]')
    .slice(0, max)
}

/** Field names that are never printed, whatever they hold (decision 0019 point 11.6). */
const PRIVATE_KEY = /pass(word|wd)?|secret|token|cookie|authoriz|credential|api[-_]?key|bearer|session|^body$|headers?$|e-?mail|address$|^query|^(user|actor|member)(id|name)?$|phone|^name$/i

/** `ip`, `ip_address`, `clientIp`, `remote-ip`, `clientIP`: case matters here, so `tip` and `zipCode` are not caught. */
const IP_KEY = /(^|[-_.])ip([-_.A-Z]|$)|[a-z](Ip|IP)([A-Z]|$)/

/** Whether a field or attribute named `key` is never written, whatever it holds (decision 0019 point 11.6). */
export const isPrivateField = (key: string): boolean => PRIVATE_KEY.test(key) || IP_KEY.test(key)
