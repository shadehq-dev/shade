import { createdAt, id } from '@shadestack/plugin-sdk/server'
import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core'

/** Places (a test's locations): the scope of the probe's helper and keeper roles (decision 0009). */
export const accountProbePlaces = pgTable('account_probe_places', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt()
})

/** Tasks at a place: a helper of the place reads them, a keeper also manages them. */
export const accountProbeTasks = pgTable('account_probe_tasks', {
  id: id(),
  placeId: uuid('place_id').notNull().references(() => accountProbePlaces.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  createdAt: createdAt()
}, t => [
  index('account_probe_tasks_place_id_idx').on(t.placeId)
])
