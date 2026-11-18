import * as z from 'zod'

/*
 * Spam checks for public routes (decision 0049, batch C7; experimental in decision 0009): what an anonymous visitor's
 * form posts carries, and how a route tells a person from a bot. Plugins' public routes (the forms plugin's, appointments'
 * bookings) share it, so the site's islands send the same two fields to each (`@shadestack/render/island`).
 * Browser-safe: a zod shape, a pure check and the rate limit a route declares.
 *
 * - `website`, the honeypot: a hidden field people leave empty and bots fill in.
 * - `elapsedMs`, how long the form was open: the site always sends it, so one sent without it, or within
 *   `SPAM_MIN_FILL_MS`, is a bot's.
 * A route that finds spam answers as if it succeeded and stores nothing, so a bot learns nothing; the rate limit per IP
 * (`SPAM_CHECK_RATE_LIMIT`, the route's `rateLimit`) holds back the rest.
 */

/** A form sent sooner than this after it opened is a bot's: 3 seconds. */
export const SPAM_MIN_FILL_MS = 3000

/** The fields a public form posts for the spam check: spread them into the route's input, `z.object({ ...SpamCheckFields, … })`. */
export const SpamCheckFields = {
  /** Honeypot: people leave it empty; a filled-in post is dropped quietly. */
  website: z.string().max(500).optional(),
  /** Milliseconds the form was open; very fast posts are bots. */
  elapsedMs: z.number().int().min(0).optional()
}

/** True when a parsed post fails the spam check: the honeypot is filled in, or the form was open under 3 seconds or for an unknown time. */
export function isSpam(post: { website?: string | undefined, elapsedMs?: number | undefined }): boolean {
  return !!post.website || post.elapsedMs === undefined || post.elapsedMs < SPAM_MIN_FILL_MS
}

/** The rate limit for a public route that takes a form from visitors: 5 posts per IP in 10 minutes. */
export const SPAM_CHECK_RATE_LIMIT: Readonly<{ limit: number, windowMs: number, key: 'ip' }> = Object.freeze({ limit: 5, windowMs: 10 * 60_000, key: 'ip' })
