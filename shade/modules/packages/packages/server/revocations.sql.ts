import { integer, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core'
import { id } from '../../../../kernel/db/columns.ts'

/**
 * The revocations in force (decision 0019 points 6.4 and 6.5, batch RS6b): the entries of every signed revocation
 * list applied — the image's at start, a fetched one when the instance uses the catalogue (RS6e) — so a fetched
 * list survives a restart. Adds only: a list never takes an entry back, so no row is ever updated or deleted; each
 * row keeps the sequence of the list it arrived in.
 */
export const moduleRevocations = pgTable('module_revocations', {
  id: id(),
  /** `key`: a revoked public key (its full SHA-256 fingerprint in `value`, its id in `keyId`); `package`: a revoked package hash. */
  kind: text('kind', { enum: ['key', 'package'] }).notNull(),
  /** The revoked key's full SHA-256 fingerprint (64 hex) or the package's SHA-256 hash (64 hex). */
  value: text('value').notNull(),
  /** For a key: the id the list named it by (`main`, `backup`, `main-2`, …); null for a package hash. */
  keyId: text('key_id'),
  /** The sequence number of the list the entry arrived in. */
  sequence: integer('sequence').notNull(),
  /** When the entry was first stored. */
  arrivedAt: timestamp('arrived_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  unique('module_revocations_kind_value_unique').on(t.kind, t.value)
])
