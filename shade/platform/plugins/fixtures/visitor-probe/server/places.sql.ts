import { createdAt, id } from '@shadestack/plugin-sdk/server'
import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core'

/** Places (a test's locations): the scope of the probe's helper and keeper groups (decision 0070). */
export const visitorProbePlaces = pgTable('visitor_probe_places', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt()
})

/** Tasks at a place: a helper of the place reads them, a keeper also manages them. */
export const visitorProbeTasks = pgTable('visitor_probe_tasks', {
  id: id(),
  placeId: uuid('place_id').notNull().references(() => visitorProbePlaces.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  createdAt: createdAt()
}, t => [
  index('visitor_probe_tasks_place_id_idx').on(t.placeId)
])
