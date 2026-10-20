import { createdAt, id } from '@shadestack/plugin-sdk/server'
import { pgTable, text } from 'drizzle-orm/pg-core'

/** A table of its own, made by the package's migration when the API loads it. */
export const devProbeNotes = pgTable('dev_probe_notes', {
  id: id(),
  text: text('text').notNull(),
  createdAt: createdAt()
})
