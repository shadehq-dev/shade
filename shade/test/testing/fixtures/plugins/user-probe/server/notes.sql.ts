import { createdAt, id, userReference } from '@shadestack/plugin-sdk/server'
import { index, pgTable, text } from 'drizzle-orm/pg-core'

/** Notes that belong to a user: they go with the account. */
export const userProbeNotes = pgTable('user_probe_notes', {
  id: id(),
  userId: userReference('user_id').notNull(),
  text: text('text').notNull(),
  createdAt: createdAt()
}, t => [
  index('user_probe_notes_user_id_idx').on(t.userId)
])
