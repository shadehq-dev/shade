import type { ServiceContext } from '../../../../kernel/context.ts'
import { guardedFetch, type OutboundSeams } from '../../../../kernel/outbound.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { compareVersions } from '../../../../kernel/modules/compat.ts'
import { MAX_UPDATE_FEED_BYTES, UpdateFeed, type UpdateFeedRelease, type UpdateNotice } from '../shared/notice.ts'

/*
 * The update notice (decision 0001 point 10, batch UP3): the one outside call SHADE makes about itself, and only when
 * the operator chose a feed (`SHADE_UPDATE_FEED_URL`; none by default). A plain GET through the kernel's outbound path
 * under the updates' own breaker (owner `upgrades`, listed under Outside services when it keeps failing): https only,
 * public addresses only, 5 seconds, at most `MAX_UPDATE_FEED_BYTES`. Nothing about the instance goes with it: no
 * version, no address, no header of SHADE's. The answer is checked against the feed's schema and kept for six hours
 * in this container, so opening Settings asks the feed at most that often. It only tells: nothing is downloaded.
 */

/** How long an answer, or a failure, is kept before the feed is asked again. */
export const UPDATE_FEED_KEPT_MS = 6 * 60 * 60_000
const UPDATE_FEED_TIMEOUT_MS = 5000

type FeedRead = { at: number, releases: UpdateFeedRelease[], problem: null } | { at: number, releases: null, problem: 'unreachable' | 'invalid' }

let seams: OutboundSeams = {}
const kept = new Map<string, Promise<FeedRead>>()

/** Test stand-ins for the connection (never a real feed in a test); forgets what was kept. */
export function setUpdateFeedSeams(given: OutboundSeams): void {
  seams = given
  kept.clear()
}

async function readFeed(url: string, now: number): Promise<FeedRead> {
  let response: Response
  try {
    response = await guardedFetch(url, { headers: { accept: 'application/json' } }, {
      check: target => (target.protocol === 'https:' ? { allow: true } : { allow: false, reason: 'scheme' })
    }, { ...seams, owner: 'upgrades', timeoutMs: UPDATE_FEED_TIMEOUT_MS, maxBytes: MAX_UPDATE_FEED_BYTES })
  } catch {
    // Refused (an address inside the network, a redirect off https), no answer, or over the cap.
    return { at: now, releases: null, problem: 'unreachable' }
  }
  if (!response.ok) return { at: now, releases: null, problem: 'unreachable' }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return { at: now, releases: null, problem: 'invalid' }
  }
  const feed = UpdateFeed.safeParse(body)
  return feed.success ? { at: now, releases: feed.data.releases, problem: null } : { at: now, releases: null, problem: 'invalid' }
}

/** The feed's answer, asked again once the kept one is `UPDATE_FEED_KEPT_MS` old; two requests at once ask once. */
function feedAt(url: string, now: number): Promise<FeedRead> {
  const read = kept.get(url)
  if (read) {
    return read.then((found) => {
      if (now - found.at < UPDATE_FEED_KEPT_MS) return found
      if (kept.get(url) === read) kept.set(url, readFeed(url, now))
      return kept.get(url)!
    })
  }
  const fresh = readFeed(url, now)
  kept.set(url, fresh)
  return fresh
}

/**
 * What Settings, Updates shows about newer versions: without a feed, that there is none, and nobody is asked; with
 * one, the newest release it lists that is newer than `current` (pre-releases left out), or why the feed could not be
 * read. Permission: `upgrades.read`, as the update history.
 */
export async function updateNotice(ctx: ServiceContext, options: { feedUrl: string | null, current: string }, now = Date.now()): Promise<UpdateNotice> {
  assertCan(ctx.actor, 'upgrades.read')
  if (!options.feedUrl) return { feed: false, newer: null, problem: null, checkedAt: null }
  const read = await feedAt(options.feedUrl, now)
  const checkedAt = new Date(read.at).toISOString()
  if (!read.releases) return { feed: true, newer: null, problem: read.problem, checkedAt }
  const newest = read.releases
    .filter(release => !release.version.includes('-') && compareVersions(release.version, options.current) > 0)
    .sort((a, b) => compareVersions(b.version, a.version))[0]
  return {
    feed: true,
    newer: newest ? { version: newest.version, date: newest.date ?? null, notes: newest.notes ?? null } : null,
    problem: null,
    checkedAt
  }
}
