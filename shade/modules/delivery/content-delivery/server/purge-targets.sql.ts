import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, markSecret } from '../../../../kernel/db/columns.ts'
import { frontends } from './frontends.sql.ts'

/** What waits to be purged on a target: merged from every burst until its next purge (decision 0016 point 11.7). */
export interface PendingPurge {
  /** Everything on the target's host (a site after a build, Clear cache now). */
  everything?: true
  tags?: string[]
  urls?: string[]
}

/**
 * Caches in front of what SHADE serves (decision 0016 point 11): one row per purge target, with its driver's
 * settings, its token sealed with the vault, what waits to be purged and how the last purge went.
 */
export const purgeTargets = pgTable('purge_targets', {
  id: id(),
  name: text('name').notNull(),
  /** `site`, `frontend`, `api` or `media` (`PurgeFront`). */
  fronts: text('fronts').notNull(),
  frontendId: uuid('frontend_id').references(() => frontends.id, { onDelete: 'cascade' }),
  /** `cloudflare`, `fastly`, `netlify` or `webhook` (`PurgeDriverName`). */
  driver: text('driver').notNull(),
  /** The CDN's id of what is purged: Cloudflare's zone, Fastly's service or Netlify's site. */
  cdnId: text('cdn_id'),
  /** The purge webhook's address. */
  url: text('url'),
  /** The CDN's API token, or the purge webhook's signing secret: sealed with the vault, never returned. */
  tokenSealed: text('token_sealed').notNull(),
  /** What waits to be purged, null when nothing does. */
  pending: jsonb('pending').$type<PendingPurge>(),
  /** Counts each merge into `pending`: a purge clears it only when nothing was merged while it was sent. */
  pendingSeq: integer('pending_seq').notNull().default(0),
  lastPurgeAt: timestamp('last_purge_at', { withTimezone: true }),
  lastPurgeOk: boolean('last_purge_ok'),
  /** `PurgeError`, SHADE's own word for why, never the CDN's answer. */
  lastPurgeError: text('last_purge_error'),
  lastPurgeStatus: integer('last_purge_status'),
  createdAt: createdAt()
})
markSecret(purgeTargets, ['tokenSealed'])
