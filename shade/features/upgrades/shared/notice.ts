import { z } from 'zod'
import { Version } from './release.ts'

/*
 * The update notice (decision 0001 point 10, batch UP3): opt-in, off by default. When the operator sets a feed
 * (`SHADE_UPDATE_FEED_URL`, an https address of their choosing; there is no default), Settings, Updates says when the
 * feed lists a newer SHADE than the one running. It only tells: nothing is downloaded or installed. The feed comes from
 * outside, so it is read as untrusted data: capped and checked.
 */

/** The largest feed read, in bytes. */
export const MAX_UPDATE_FEED_BYTES = 64 * 1024

/** One release a feed lists: its version, the day it came out and where its release notes are. */
export const UpdateFeedRelease = z.object({
  version: Version,
  date: z.iso.date().optional(),
  notes: z.url({ protocol: /^https$/ }).max(500).optional()
}).strict()
export type UpdateFeedRelease = z.infer<typeof UpdateFeedRelease>

/** An update feed (format 1): `{ "format": 1, "releases": [{ "version": "0.2.0", "date": "2026-12-01", "notes": "https://…" }] }`. */
export const UpdateFeed = z.object({
  format: z.literal(1),
  releases: z.array(UpdateFeedRelease).max(500)
}).strict()
export type UpdateFeed = z.infer<typeof UpdateFeed>

/** What Settings, Updates shows (GET /api/upgrades/notice). */
export interface UpdateNotice {
  /** Whether the operator set a feed; without one there is nothing else. */
  feed: boolean
  /** The newest release the feed lists that is newer than the running SHADE (pre-releases left out), or null. */
  newer: { version: string, date: string | null, notes: string | null } | null
  /** Why the feed could not be read last time: `unreachable` (no answer, an error status, too large) or `invalid`. */
  problem: 'unreachable' | 'invalid' | null
  /** When the feed was last asked, or null when it never was. */
  checkedAt: string | null
}
