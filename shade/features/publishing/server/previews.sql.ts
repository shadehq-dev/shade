import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'
import { frontends } from './frontends.sql.ts'
import { releases } from './releases.sql.ts'

/**
 * Share links of core previews (C14): a preview link of an entry or a release made to live longer than 10 minutes (up
 * to 7 days), for someone outside the team. Kept so it can be listed and revoked; the token itself is never stored.
 * Every read of one checks it here (not revoked) and checks its maker's rights again. Plain 10-minute previews keep no
 * row.
 */
export const previewShares = pgTable('preview_shares', {
  id: id(),
  /** An entry's share: its collection and id, and the version it shows. Null for a release's. */
  collection: text('collection'),
  entryId: text('entry_id'),
  versionId: uuid('version_id'),
  releaseId: uuid('release_id').references(() => releases.id, { onDelete: 'cascade' }),
  frontendId: uuid('frontend_id').notNull().references(() => frontends.id, { onDelete: 'cascade' }),
  locale: text('locale'),
  createdBy: uuid('created_by').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedBy: uuid('revoked_by').references(() => teamMembers.id, { onDelete: 'set null' })
}, t => [
  index('preview_shares_entry_idx').on(t.collection, t.entryId),
  index('preview_shares_release_idx').on(t.releaseId)
])
