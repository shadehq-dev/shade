import { createdAt, id, visitorReference } from '@shadestack/plugin-sdk/server'
import { index, pgTable, text } from 'drizzle-orm/pg-core'

/** Notes that belong to a signed-in visitor: they go with the account. */
export const visitorProbeNotes = pgTable('visitor_probe_notes', {
  id: id(),
  visitorId: visitorReference('visitor_id').notNull(),
  text: text('text').notNull(),
  createdAt: createdAt()
}, t => [
  index('visitor_probe_notes_visitor_id_idx').on(t.visitorId)
])
