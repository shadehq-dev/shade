import type { ServiceContext } from './context.ts'

/*
 * Visitors without knowing who they are (decision 0018 point 3, batch ES3): a key for an IP address that is only good
 * for one purpose, whether a user agent is a bot, and the language a tag names. Core, analytics, the shop and bookings
 * each needed them and had written their own.
 */

/** User agents that are not people: crawlers, link previews, monitors, headless browsers and HTTP libraries. */
const BOTS = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|curl|wget|python|httpclient|facebookexternalhit/i

/** A purpose: lower-case letters, digits, `.`, `-` and `_`, such as `commerce.unpaid` (1 to 64 characters). */
const PURPOSE = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** A day the key is for: `YYYY-MM-DD`. */
const DAY = /^\d{4}-\d{2}-\d{2}$/

export interface VisitorKeyOptions {
  /**
   * The day (`YYYY-MM-DD`, usually in the site's time zone) the key holds for: the same address gives another key the
   * next day, so keys can't follow a visitor across days. Without it the key holds as long as APP_SECRET does.
   */
  day?: string
}

/**
 * A keyed, one-way key for a visitor's IP address, for one purpose: the vault's HMAC of the purpose, the day (when
 * given) and the address, so keys of different purposes or days never match and none can be turned back into the
 * address without APP_SECRET. For limits and caps that compare visitors (unpaid orders per address, bookings per
 * address), never to show. Null without an address or without a vault (no APP_SECRET), so a caller skips its check.
 * Throws on a purpose or day that isn't one: a typo would quietly share or split keys.
 */
export function visitorKey(ctx: Pick<ServiceContext, 'vault'>, purpose: string, ip: string | null | undefined, options: VisitorKeyOptions = {}): string | null {
  if (!PURPOSE.test(purpose)) throw new Error(`visitorKey: "${purpose}" is not a purpose (lower-case letters, digits, ".", "-" and "_")`)
  if (options.day !== undefined && !DAY.test(options.day)) throw new Error(`visitorKey: "${options.day}" is not a day (YYYY-MM-DD)`)
  const address = ip?.trim()
  if (!address || !ctx.vault) return null
  return ctx.vault.hash(`visitor|${purpose}|${options.day ?? ''}|${address.toLowerCase()}`)
}

/** Whether a request's user agent is a bot, or names none (people's browsers always send one). */
export function isBot(userAgent: string | null | undefined): boolean {
  return !userAgent?.trim() || BOTS.test(userAgent)
}

/**
 * A language tag's primary code in lower case (`en-GB` → `en`, `nl_BE` → `nl`), or `''` when it isn't one. Takes the
 * first of an `Accept-Language` header (`de-DE,de;q=0.9` → `de`).
 */
export function primaryLanguage(tag: string | null | undefined): string {
  const code = (tag ?? '').trim().split(/[-_;,]/)[0]!.toLowerCase()
  return /^[a-z]{2,3}$/.test(code) ? code : ''
}
